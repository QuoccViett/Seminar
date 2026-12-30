import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Client } from "pg";
import { EvaluationsService } from "../../../src/modules/evaluations/evaluations.service.js";

// Chỉ tạo bảng TEMP trên connection riêng rồi rollback, không ghi dữ liệu ứng dụng.
test("lối tắt ADMIN tính đủ tiến độ và loại hồ sơ chờ UNIT hoặc đã chấm lại", { skip: !process.env.DATABASE_URL }, async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  const now = new Date("2026-12-01T10:00:00Z");
  const closed = new Date(+now - 60_000);
  const before = new Date(+closed - 60_000);
  const periodId = randomUUID(); const otherPeriod = randomUUID();
  const leaf = randomUUID(); const missingLeaf = randomUUID(); const parent = randomUUID();
  const ids: Record<string, string> = Object.fromEntries(["partial", "confirm", "complete", "waiting", "submitted", "expired", "reviewed", "finalized", "draft", "other"].map((key) => [key, randomUUID()]));
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL search_path = pg_temp, public");
    await client.query(`CREATE TEMP TABLE evaluations (id uuid PRIMARY KEY, period_id uuid, status text, first_reviewed_at timestamp, supplement_submitted_at timestamp, supplement_deadline timestamp, supplement_requested_at timestamp)`);
    await client.query(`CREATE TEMP TABLE criteria (id uuid PRIMARY KEY, period_id uuid, parent_id uuid)`);
    await client.query(`CREATE TEMP TABLE criterion_scores (evaluation_id uuid, criterion_id uuid, admin_score numeric, needs_supplement boolean, reviewed_at timestamp)`);
    await client.query("INSERT INTO criteria VALUES ($1, $4, null), ($2, $4, $1), ($3, $4, $1)", [parent, leaf, missingLeaf, periodId]);
    const statuses: Record<string, string> = { waiting: "SUPPLEMENT_REQUESTED", submitted: "SUPPLEMENT_SUBMITTED", expired: "SUPPLEMENT_EXPIRED", reviewed: "SUPPLEMENT_SUBMITTED", finalized: "FINALIZED", draft: "DRAFT" };
    for (const [name, id] of Object.entries(ids)) {
      await client.query("INSERT INTO evaluations (id, period_id, status, first_reviewed_at, supplement_submitted_at, supplement_deadline) VALUES ($1, $2, $3, $4, $5, $6)", [id, name === "other" ? otherPeriod : periodId, statuses[name] ?? "PENDING_REVIEW", ["partial", "confirm", "other", "draft"].includes(name) ? null : before, ["submitted", "reviewed"].includes(name) ? closed : null, name === "waiting" ? new Date(+now + 60_000) : closed]);
      // Điểm 0 là đã chấm; điểm nhóm dù có cũng không được cộng vào tiến độ.
      for (const criterion of [parent, leaf, missingLeaf]) {
        if (name === "partial" && criterion === missingLeaf) continue;
        await client.query("INSERT INTO criterion_scores VALUES ($1, $2, $3, $4, $5)", [id, criterion, 0, criterion === leaf, name === "reviewed" ? closed : before]);
      }
    }
    let raw: Array<{ id: string; firstReview: boolean; reviewed: number; total: number; supplementRemaining: number; pendingSupplement: number }> = [];
    let selectedIds: string[] | undefined;
    let paging: { skip: number; take: number } | undefined;
    const tx = {
      $queryRaw: async (query: { text: string; values: unknown[] }) => { raw = (await client.query(query.text, query.values)).rows; return raw; },
      evaluation: {
        findMany: async (args: { where: { AND?: Array<{ id?: { in: string[] } }> }; skip: number; take: number }) => {
          selectedIds = args.where.AND?.find((item) => item.id)?.id?.in;
          paging = { skip: args.skip, take: args.take };
          return [];
        },
        count: async () => selectedIds?.length ?? Object.keys(ids).length,
      },
    };
    const prisma = { evaluation: { findMany: async () => [] }, $transaction: async (work: (value: typeof tx) => unknown) => work(tx) };
    const service = new EvaluationsService(prisma as never, {} as never, { databaseNow: async () => now } as never);
    const admin = { id: randomUUID(), role: "ADMIN" as const, unitId: null };
    const query = { periodId, page: 2, pageSize: 1, sortOrder: "desc" as const, reviewQueue: "FIRST_REVIEW" as const };
    const first = await service.list(query, admin);
    assert.deepEqual(first.reviewQueueCounts, { firstReview: 2, pendingSupplement: 1, supplementReview: 2 });
    assert.equal(first.total, 2);
    assert.deepEqual(new Set(selectedIds), new Set([ids.partial, ids.confirm]));
    assert.deepEqual(paging, { skip: 1, take: 1 });
    assert.deepEqual(raw.find((item) => item.id === ids.partial), { id: ids.partial, firstReview: true, reviewed: 1, total: 2, pendingSupplement: 0, supplementRemaining: 0 });
    assert.equal(raw.find((item) => item.id === ids.confirm)?.reviewed, 2);
    assert.equal(raw.find((item) => item.id === ids.waiting)?.supplementRemaining, 0);
    assert.equal(raw.find((item) => item.id === ids.reviewed)?.supplementRemaining, 0);
    assert.ok(!raw.some((item) => [ids.finalized, ids.draft, ids.other].includes(item.id)));
    await service.list({ ...query, page: 1, reviewQueue: "SUPPLEMENT_REVIEW" }, admin);
    assert.deepEqual(new Set(selectedIds), new Set([ids.submitted, ids.expired]));
    await service.list({ ...query, page: 1, reviewQueue: "PENDING_SUPPLEMENT" }, admin);
    assert.deepEqual(selectedIds, [ids.complete]);
    // Chấm lại sau khi đóng: điểm không đổi vẫn hoàn thành việc cần làm.
    await client.query("UPDATE criterion_scores SET reviewed_at = $1 WHERE evaluation_id = $2", [now, ids.submitted]);
    const after = await service.list({ ...query, page: 1, reviewQueue: "SUPPLEMENT_REVIEW" }, admin);
    assert.deepEqual(after.reviewQueueCounts, { firstReview: 2, pendingSupplement: 1, supplementReview: 1 });
    assert.deepEqual(selectedIds, [ids.expired]);
    await assert.rejects(service.list(query, { id: randomUUID(), role: "UNIT", unitId: randomUUID() }), /Chỉ quản trị viên/);
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
});
