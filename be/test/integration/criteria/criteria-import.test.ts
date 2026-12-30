import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import { NestFactory } from "@nestjs/core";
import type { PrismaService as Db } from "../../../src/prisma/prisma.service.js";
import { verifyEmailEvents } from "../../helpers/email-events.js";

type Body = {
  id: string; accessToken: string; code: string; status: string; criteriaVisible: boolean;
  validRows: number; invalidRows: number; imported: number; selfScore: number; selfTotal: number;
  items: Body[]; criteria: Body[]; criterionId: string;
};

test("Excel tổng linh hoạt và email theo sự kiện qua HTTP/PostgreSQL", { timeout: 180000 }, async () => {
  const url = process.env.CRITERIA_TEST_DATABASE_URL;
  assert.ok(url && new URL(url).pathname === "/criteria_import_test", "Cần database criteria_import_test riêng");
  Object.assign(process.env, {
    DATABASE_URL: url, NODE_ENV: "test", JWT_SECRET: `criteria-test-${randomUUID()}`,
    WEB_ORIGINS: "http://127.0.0.1:5179", PUBLIC_APP_URL: "http://127.0.0.1:5179",
    EMAIL_ENABLED: "false", WEB_PUSH_ENABLED: "false", ZALO_ZNS_ENABLED: "false",
    MFA_ENABLED: "false", MFA_REQUIRED_ROLES: "", SINGLE_SESSION_ENABLED: "false",
    BACKGROUND_JOBS_ENABLED: "false", BACKGROUND_QUEUE_ENABLED: "false", REDIS_URL: "",
  });
  const dist = new URL("../../../dist/", import.meta.url);
  const { AppModule } = await import(new URL("app.module.js", dist).href);
  const { PrismaService } = await import(new URL("prisma/prisma.service.js", dist).href);
  const { AuditService } = await import(new URL("common/services/audit.service.js", dist).href);
  const { AllExceptionsFilter } = await import(new URL("common/filters/all-exceptions.filter.js", dist).href);
  const { createApiValidationPipe } = await import(new URL("common/pipes/api-validation.pipe.js", dist).href);
  const app = await NestFactory.create(AppModule, { logger: false });
  app.useGlobalFilters(new AllExceptionsFilter()); app.useGlobalPipes(createApiValidationPipe());
  await app.listen(0, "127.0.0.1");
  const db = app.get<Db>(PrismaService);
  const base = `${await app.getUrl()}/api/v1`;
  const api = async (method: string, path: string, token?: string, data?: unknown) => {
    const response = await fetch(`${base}/${path}`, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    return { status: response.status, body: await response.json() as Body };
  };
  try {
    const now = new Date(); const suffix = randomUUID().slice(0, 8);
    const unitId = randomUUID(); const adminId = randomUUID(); const unitUserId = randomUUID();
    const password = `Fixture-${randomUUID()}`; const passwordHash = await bcrypt.hash(password, 4);
    await db.unit.create({ data: { id: unitId, code: `IMPORT-${suffix}`, name: "Đơn vị kiểm import", createdAt: now, updatedAt: now } });
    await db.user.createMany({ data: [
      { id: adminId, username: `import-admin-${suffix}`, role: "ADMIN", unitId: null },
      { id: unitUserId, username: `import-unit-${suffix}`, role: "UNIT", unitId },
    ].map((item) => ({ ...item, fullName: "Tài khoản kiểm thử", passwordHash, mustChangePassword: false, createdAt: now, updatedAt: now })) });
    const admin = (await api("POST", "auth/login", undefined, { username: `import-admin-${suffix}`, password })).body.accessToken;
    const unit = (await api("POST", "auth/login", undefined, { username: `import-unit-${suffix}`, password })).body.accessToken;
    assert.ok(admin && unit);
    const max = await db.evaluationPeriod.aggregate({ _max: { year: true } });
    const created = await api("POST", "evaluation-periods", admin, { year: (max._max.year ?? 2049) + 1, name: "Kiểm Excel 300 điểm", maxTotalScore: 300, criteriaMode: "FLAT_300", selfEvalStart: new Date(+now + 180000).toISOString(), selfEvalDeadline: new Date(+now + 3600000).toISOString() });
    assert.equal(created.status, 201);
    const periodId = created.body.id; const path = `evaluation-periods/${periodId}`;
    const template = await fetch(`${base}/${path}/criteria/import/template`, { headers: { Authorization: `Bearer ${admin}` } });
    assert.equal(template.status, 200);
    const bytes = Buffer.from(await template.arrayBuffer());
    const upload = async (action: string, buffer: Buffer) => {
      const form = new FormData(); form.append("file", new Blob([new Uint8Array(buffer)]), "criteria.xlsx");
      const r = await fetch(`${base}/${path}/criteria/import/${action}`, { method: "POST", headers: { Authorization: `Bearer ${admin}` }, body: form });
      return { status: r.status, body: await r.json() as Body };
    };
    const bad = new ExcelJS.Workbook(); await bad.xlsx.load(bytes as unknown as Parameters<typeof bad.xlsx.load>[0]);
    bad.getWorksheet("TieuChi")!.getCell("C2").value = 4.99;
    const invalid = Buffer.from(await bad.xlsx.writeBuffer());
    assert.ok((await upload("preview", invalid)).body.invalidRows > 0);
    assert.equal((await upload("confirm", invalid)).status, 400);
    assert.equal(await db.criterion.count({ where: { periodId } }), 0);
    assert.equal((await upload("preview", bytes)).body.validRows, 30);
    assert.equal((await upload("confirm", bytes)).body.imported, 30);
    assert.equal((await upload("confirm", bytes)).status, 400);
    const thresholds = [
      { rating: "EXCELLENT", label: "Xuất sắc", minPercent: 85, minExclusive: true },
      { rating: "GOOD", label: "Tốt", minPercent: 65, minExclusive: false },
      { rating: "PASS", label: "Đạt", minPercent: 50, minExclusive: false },
      { rating: "FAIL", label: "Chưa đạt", minPercent: 0, minExclusive: false },
    ];
    assert.equal((await api("PUT", `${path}/thresholds`, admin, thresholds)).status, 200);
    const published = await api("POST", `${path}/publish`, admin);
    assert.equal(published.status, 200, JSON.stringify(published.body));
    const evaluation = await db.evaluation.findUniqueOrThrow({ where: { periodId_unitId: { periodId, unitId } }, include: { criterionScores: true } });
    assert.equal(evaluation.criterionScores.length, 30);
    assert.ok(evaluation.criterionScores.every((score) => score.selfScore?.eq(0)));
    const recordPath = `evaluations/${evaluation.id}`;
    assert.equal((await api("GET", recordPath, unit)).body.criteriaVisible, false);
    await db.evaluationPeriod.update({ where: { id: periodId }, data: { selfEvalStart: new Date(Date.now() - 1000), phase: "SELF_EVAL" } });
    const detail = (await api("GET", recordPath, unit)).body;
    assert.ok(detail.criteria.every((criterion) => criterion.selfScore === 0));
    const criterionId = detail.criteria[0]!.criterionId;
    assert.equal((await api("PUT", `${recordPath}/scores/${criterionId}/self`, unit, { selfScore: 10.01 })).status, 422);
    assert.equal((await api("PUT", `${recordPath}/scores/${criterionId}/self`, unit, { selfScore: 8 })).status, 200);
    const total = await db.criterionScore.aggregate({ where: { evaluationId: evaluation.id }, _sum: { selfScore: true } });
    assert.equal(total._sum.selfScore?.toNumber(), 8);
    assert.equal((await api("POST", `${recordPath}/submit`, unit, {})).status, 200);
    await db.evaluationPeriod.update({ where: { id: periodId }, data: { phase: "FIRST_REVIEW" } });
    const reviewPath = `admin/evaluations/${evaluation.id}`;
    assert.equal((await api("PUT", `${reviewPath}/scores/${criterionId}/review`, admin, { adminScore: 6 })).status, 422);
    assert.equal((await api("PUT", `${reviewPath}/scores/${criterionId}/review`, admin, { adminScore: 6, adminComment: "Trừ 2 điểm khi thẩm định" })).status, 200);
    const score = await db.criterionScore.findUniqueOrThrow({ where: { evaluationId_criterionId: { evaluationId: evaluation.id, criterionId } } });
    assert.equal(score.adminScore?.toNumber(), 6);
    assert.equal(score.adminComment, "Trừ 2 điểm khi thẩm định");
    const flexible = await api("POST", "evaluation-periods", admin, { year: (max._max.year ?? 2049) + 2, name: "Kỳ linh hoạt", maxTotalScore: 125.5, criteriaMode: "FLAT_300", selfEvalStart: new Date(Date.now() + 180000).toISOString(), selfEvalDeadline: new Date(Date.now() + 3600000).toISOString() });
    assert.equal(flexible.status, 201);
    const flexiblePath = `evaluation-periods/${flexible.body.id}`;
    assert.equal((await api("PATCH", flexiblePath, admin, { maxTotalScore: 100 })).status, 200);
    const flexibleTemplate = await fetch(`${base}/${flexiblePath}/criteria/import/template`, { headers: { Authorization: `Bearer ${admin}` } });
    const flexibleBytes = await flexibleTemplate.arrayBuffer();
    const form = new FormData(); form.append("file", new Blob([flexibleBytes]), "flexible.xlsx");
    const imported = await fetch(`${base}/${flexiblePath}/criteria/import/confirm`, { method: "POST", headers: { Authorization: `Bearer ${admin}` }, body: form });
    assert.equal(imported.status, 201); assert.equal(((await imported.json()) as Body).imported, 10);
    assert.equal((await api("PUT", `${flexiblePath}/thresholds`, admin, thresholds)).status, 200);
    assert.equal((await api("POST", `${flexiblePath}/publish`, admin)).status, 200);
    await verifyEmailEvents(db, app.get(AuditService), [adminId, unitUserId], evaluation.id);
  } finally { await app.close(); }
});
