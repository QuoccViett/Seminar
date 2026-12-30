import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { NestFactory } from "@nestjs/core";
import { createVc12Harness } from "../../helpers/review-support.js";
import type { RuntimeCache } from "../../../src/common/services/runtime-cache.service.js";

/** Hai app có cache L1 độc lập, cùng DB/Redis; không cài middleware xóa cache sau response. */
test("Phase 2: hook sau commit, rollback, cấu hình mới và thu hồi quyền giữa replica", async () => {
  const h = await createVc12Harness({ url: process.env.PHASE2_TEST_DATABASE_URL, name: "phase2_test" });
  const dist = new URL("../../../dist/", import.meta.url);
  const { AppModule } = await import(new URL("app.module.js", dist).href);
  const { RuntimeCache: CacheToken } = await import(new URL("common/services/runtime-cache.service.js", dist).href);
  const { REDIS } = await import(new URL("common/redis/redis.module.js", dist).href);
  const { AllExceptionsFilter } = await import(new URL("common/filters/all-exceptions.filter.js", dist).href);
  const { createApiValidationPipe } = await import(new URL("common/pipes/api-validation.pipe.js", dist).href);
  const second = await NestFactory.create(AppModule, { logger: false });
  second.useGlobalFilters(new AllExceptionsFilter()); second.useGlobalPipes(createApiValidationPipe());
  await second.listen(0, "127.0.0.1");
  const cache = h.app.get<RuntimeCache>(CacheToken);
  const redis = h.app.get(REDIS);
  const remote = await second.getUrl();
  const request = async (method: string, path: string, token: string, body?: unknown) => {
    const response = await fetch(`${remote}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };
  try {
    const s = await h.scenario(1, 100, [30, 20], false);
    const row = s.records[0];
    const user = await h.prisma.user.findFirstOrThrow({ where: { unitId: row.unitId } });
    const scope = `auth:${user.id}`;
    const relevantCache = redis ? second.get<RuntimeCache>(CacheToken) : cache;
    // Không Redis chỉ có một replica: dùng app chính để kiểm đúng fallback bộ nhớ.
    const userRequest = (method: string, path: string, body?: unknown) => redis ? request(method, path, row.token, body) : h.request(method, path, row.token, body);
    assert.equal((await userRequest("GET", "notifications/unread-count")).status, 200);
    assert.equal((await userRequest("POST", "notifications/read-all", {})).status, 201);
    const before = await relevantCache.remember(scope, 60_000, async () => null);
    assert.ok(before);

    // Rollback không chạy hiệu ứng; version không đổi và giá trị nóng còn dùng được.
    const bellScope = `bell:${user.id}:rollback-probe`;
    assert.equal(await relevantCache.remember(bellScope, 60_000, async () => "trước"), "trước");
    const version = redis ? await redis.get(`ver:ns:{bell:${user.id}}`) : null;
    await assert.rejects(h.prisma.$transaction(async tx => {
      await h.notifications.notifyUser(tx, { userId: user.id, type: "TEST", title: "Hoàn tác", body: "Không tăng chuông", channels: [] });
      throw new Error("Chủ động hoàn tác");
    }));
    if (redis) assert.equal(await redis.get(`ver:ns:{bell:${user.id}}`), version);
    assert.equal(await relevantCache.remember(bellScope, 60_000, async () => "sau"), "trước", "Rollback giữ cache cũ, không chạy hook");
    assert.equal((await userRequest("GET", "notifications/unread-count")).body.count, 0);
    await h.prisma.$transaction(tx => h.notifications.notifyUser(tx, { userId: user.id, type: "TEST", title: "Sau commit", body: "Chuông replica khác", channels: [] }));
    assert.equal((await userRequest("GET", "notifications/unread-count")).body.count, 1);
    await h.prisma.$transaction(tx => h.notifications.enqueueMany(tx, [{ userId: user.id, type: "TEST", title: "Fanout", body: "Thông báo outbox", channels: [] }]));
    await h.notifications.flushOutbox();
    assert.equal((await userRequest("GET", "notifications/unread-count")).body.count, 2);

    const summaryPath = `evaluations/${row.evaluationId}/score-summary`;
    const cached = await userRequest("GET", summaryPath);
    assert.equal(cached.status, 200);
    const source = relevantCache.remember.bind(relevantCache);
    relevantCache.remember = (key, ttl, read) => key.startsWith("period:") ? read() : source(key, ttl, read);
    assert.deepEqual((await userRequest("GET", summaryPath)).body, cached.body, "Cấu hình cache và DB cho cùng kết quả Decimal");
    relevantCache.remember = source;
    await cache.invalidatePeriod(s.periodId);
    assert.equal((await userRequest("GET", summaryPath)).body.selfTotal, cached.body.selfTotal);
    assert.equal((await userRequest("PUT", `evaluations/${row.evaluationId}/scores/${s.leaf1}/self`, { selfScore: 31, selfNote: "Kiểm cấu hình cache" })).status, 200);
    assert.equal((await userRequest("GET", summaryPath)).body.selfTotal, 51);

    assert.equal((await h.request("PATCH", `users/${user.id}/status`, h.adminToken, { isActive: false })).status, 200);
    assert.equal((await userRequest("GET", "notifications/unread-count")).status, 401);
    assert.equal((await h.request("PATCH", `users/${user.id}/status`, h.adminToken, { isActive: true })).status, 200);

    // Cấu hình nháp chỉ đọc DB; cả sửa tiêu chí và đổi ngưỡng phải tăng version trước công bố.
    const maximum = await h.prisma.evaluationPeriod.aggregate({ _max: { year: true } });
    const draft = await h.request("POST", "evaluation-periods", h.adminToken, { year: (maximum._max.year ?? 2050) + 1, name: "Cấu hình Phase 2", maxTotalScore: 100, selfEvalStart: new Date(Date.now() + 3600000).toISOString(), selfEvalDeadline: new Date(Date.now() + 7200000).toISOString() });
    assert.equal(draft.status, 201);
    const criterion = await h.request("POST", `evaluation-periods/${draft.body.id}/criteria`, h.adminToken, { code: "C", name: "Trước sửa", maxScore: 100, sortOrder: 0, evidenceRequired: false });
    assert.equal(criterion.status, 201);
    const prior = redis ? Number(await redis.get(`ver:ns:{period:${draft.body.id}}`)) : 0;
    assert.equal((await h.request("PATCH", `evaluation-periods/${draft.body.id}/criteria/${criterion.body.id}`, h.adminToken, { name: "Sau sửa" })).status, 200);
    assert.equal((await h.request("PUT", `evaluation-periods/${draft.body.id}/thresholds`, h.adminToken, [
      { rating: "EXCELLENT", label: "Xuất sắc", minPercent: 90, minExclusive: true },
      { rating: "GOOD", label: "Tốt", minPercent: 70 },
      { rating: "PASS", label: "Đạt", minPercent: 45 },
      { rating: "FAIL", label: "Chưa đạt", minPercent: 0 },
    ])).status, 200);
    if (redis) assert.ok(Number(await redis.get(`ver:ns:{period:${draft.body.id}}`)) > prior);
    assert.equal((await h.request("POST", `evaluation-periods/${draft.body.id}/publish`, h.adminToken, {})).status, 200);
    const cfg = await h.request("GET", `evaluation-periods/${draft.body.id}`, h.adminToken);
    assert.match(JSON.stringify(cfg.body), /Sau sửa/);
    const published = await h.prisma.evaluation.findFirstOrThrow({ where: { periodId: draft.body.id, unitId: row.unitId } });
    const detail = await h.request("GET", `evaluations/${published.id}`, h.adminToken);
    assert.equal(detail.status, 200);
    assert.match(JSON.stringify(detail.body), /Sau sửa/, "Hồ sơ công bố dùng cây mới sau chỉnh cấu hình");
  } finally { await second.close(); await h.app.close(); }
});
