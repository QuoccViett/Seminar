import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { validate } from "class-validator";
import { Prisma } from "../../../../src/generated/prisma/client.js";
import { ReviewScoreDto } from "../../../../src/modules/evaluations/dto/review.dto.js";
import { ReviewService } from "../../../../src/modules/evaluations/review.service.js";

/** Dựng transaction giả để kiểm các nhánh nghiệp vụ độc lập với PostgreSQL
 * Ghi lại điểm và audit để kiểm lý do bị từ chối không tạo dữ liệu
 */
function fixture() {
  const now = new Date("2026-11-18T00:00:00Z");
  const score = { id: "score", selfScore: new Prisma.Decimal(8), adminScore: null, adminComment: null, criterion: { periodId: "period", maxScore: new Prisma.Decimal(10), children: [] } };
  const evaluation = { id: "evaluation", status: "PENDING_REVIEW", period: { phase: "FIRST_REVIEW", publishedAt: now } };
  const writes: unknown[] = [];
  const tx = {
    $queryRaw: async () => [],
    evaluation: { findUnique: async (args: { select?: unknown }) => args.select ? { periodId: "period" } : evaluation },
    criterionScore: { findUnique: async () => score, update: async ({ data }: { data: object }) => { writes.push(data); return { ...score, ...data }; } },
  };
  const prisma = { $transaction: async (callback: (value: typeof tx) => Promise<unknown>) => callback(tx) };
  const audit = { record: async (entry: unknown) => { writes.push(entry); } };
  const state = { databaseNow: async () => now, reconcileSupplement: async () => evaluation };
  const service = new ReviewService(prisma as never, audit as never, state as never, {} as never);
  return { service, writes, score, evaluation };
}

/** Kiểm điểm thay đổi cần lý do, quá tối đa bị chặn và điểm hợp lệ ghi cùng audit
 * Điểm bằng tự chấm vẫn chấp nhận số không như một giá trị thật
 */
test("thẩm định kiểm lý do và điểm tối đa trước khi ghi audit", async () => {
  const { service, writes, score } = fixture();
  const admin = { id: "admin", role: "ADMIN" as const, unitId: null };
  await assert.rejects(service.review("evaluation", "criterion", { adminScore: 6 }, admin));
  await assert.rejects(service.review("evaluation", "criterion", { adminScore: 11, adminComment: "Lý do" }, admin));
  assert.equal(writes.length, 0);
  const result = await service.review("evaluation", "criterion", { adminScore: 6, adminComment: "Thiếu minh chứng" }, admin);
  assert.equal(result?.adminScore, 6);
  assert.equal(result?.reviewedById, "admin");
  assert.equal(writes.length, 2);
  score.selfScore = new Prisma.Decimal(0);
  assert.equal((await service.review("evaluation", "criterion", { adminScore: 0 }, admin))?.adminScore, 0);
});

/** DTO từ chối điểm âm, vô hạn và quá hai chữ số thập phân trước khi gọi service
 * UNIT bị chặn cả khi service được gọi trực tiếp ngoài controller có guard
 */
test("validation và vai trò bảo vệ đầu vào thẩm định", async () => {
  for (const value of [-1, Infinity, 1.001]) {
    assert.ok((await validate(Object.assign(new ReviewScoreDto(), { adminScore: value }))).length);
  }
  const { service, writes } = fixture();
  await assert.rejects(service.review("evaluation", "criterion", { adminScore: 8 }, { id: "unit", role: "UNIT", unitId: "unit" }));
  assert.equal(writes.length, 0);
});

test("lưu, sửa, bỏ yêu cầu chờ mở mà không kích hoạt hoặc thông báo UNIT", async () => {
  const now = new Date("2026-11-18T00:00:00Z");
  const scores = ["a", "b"].map((id) => ({ id, criterionId: id, needsSupplement: false, supplementNote: null as string | null }));
  const evaluation = { period: { phase: "FIRST_REVIEW" }, status: "PENDING_REVIEW", firstReviewedAt: null as Date | null, supplementRequestedAt: null };
  const tx = {
    $queryRaw: async () => [],
    evaluation: { findUnique: async (args: { select?: unknown }) => args.select ? { periodId: "period" } : evaluation },
    criterionScore: {
      findMany: async (args: { where: { criterionId: { in: string[] } } }) => scores.filter((item) => args.where.criterionId.in.includes(item.criterionId)),
      updateMany: async () => { scores.forEach((item) => { item.needsSupplement = false; item.supplementNote = null; }); },
      update: async ({ where, data }: { where: { id: string }; data: object }) => Object.assign(scores.find((item) => item.id === where.id)!, data),
    },
  };
  const prisma = { $transaction: async (callback: (value: typeof tx) => Promise<unknown>) => callback(tx) };
  const service = new ReviewService(prisma as never, { record: async () => {} } as never, { databaseNow: async () => now } as never, {} as never);
  const admin = { id: "admin", role: "ADMIN" as const, unitId: null };
  await service.requestSupplement("evaluation", { items: [{ criterionId: "a", note: " Hướng dẫn A " }, { criterionId: "b", note: "Hướng dẫn B" }] }, admin);
  assert.equal(scores[0].supplementNote, "Hướng dẫn A");
  assert.equal(evaluation.status, "PENDING_REVIEW");
  assert.equal(evaluation.supplementRequestedAt, null);
  evaluation.firstReviewedAt = now;
  await service.requestSupplement("evaluation", { items: [{ criterionId: "b", note: "Sửa B" }] }, admin);
  assert.equal(scores[0].needsSupplement, false);
  assert.equal(scores[1].supplementNote, "Sửa B");
  await service.requestSupplement("evaluation", { items: [] }, admin);
  assert.ok(scores.every((item) => !item.needsSupplement));
  evaluation.period.phase = "SUPPLEMENT";
  await assert.rejects(service.requestSupplement("evaluation", { items: [] }, admin), /Chỉ được sửa/);
});

test("không cho thẩm định bổ sung trước FINAL_REVIEW kể cả đã nộp hoặc hết hạn", async () => {
  const { service, evaluation, writes } = fixture();
  const admin = { id: "admin", role: "ADMIN" as const, unitId: null };
  for (const phase of ["FIRST_REVIEW", "SUPPLEMENT"]) {
    evaluation.period.phase = phase;
    for (const status of ["SUPPLEMENT_SUBMITTED", "SUPPLEMENT_EXPIRED"]) {
      evaluation.status = status;
      await assert.rejects(service.review("evaluation", "criterion", { adminScore: 8 }, admin), /chưa ở trạng thái/);
    }
  }
  assert.equal(writes.length, 0);
});

test("chặn chốt nếu thiếu điểm hoặc nội dung bổ sung chưa được thẩm định mới", async () => {
  const now = new Date("2026-12-02T00:00:00Z");
  const baselineTime = new Date(+now - 1000);
  const score = { selfScore: new Prisma.Decimal(8), selfNote: "Đã sửa", adminScore: null as Prisma.Decimal | null, reviewedAt: baselineTime, needsSupplement: true, evidences: [], supplementBaseline: { capturedAt: baselineTime.toISOString(), content: { selfScore: "8", selfNote: "Cũ", evidenceIds: [] } } };
  const evaluation = { id: "evaluation", periodId: "period", firstReviewedAt: baselineTime, status: "SUPPLEMENT_SUBMITTED", period: { phase: "FINAL_REVIEW" } };
  let finalized = false;
  const tx = {
    $queryRaw: async () => [{ current_total: new Prisma.Decimal(8), current_percent: new Prisma.Decimal(80), suggested_rating: "GOOD" }],
    evaluation: { findUnique: async (args: { select?: unknown }) => args.select ? { periodId: "period" } : evaluation, update: async () => { finalized = true; return { status: "FINALIZED" }; } },
    criterionScore: { findMany: async () => [score] }, criterion: { count: async () => 1 },
    ratingThreshold: { findFirstOrThrow: async () => ({ label: "Đạt" }) },
    statusHistory: { create: async () => {} }, user: { findMany: async () => [] },
  };
  const prisma = { $transaction: async (callback: (value: typeof tx) => unknown) => callback(tx) };
  const service = new ReviewService(prisma as never, { record: async () => {} } as never, { databaseNow: async () => now, reconcileSupplement: async () => evaluation } as never, {} as never);
  const admin = { id: "admin", role: "ADMIN" as const, unitId: null };
  await assert.rejects(service.finalize("evaluation", admin), /chấm lại nội dung/);
  score.adminScore = new Prisma.Decimal(8);
  await assert.rejects(service.finalize("evaluation", admin), /chấm lại nội dung/);
  assert.equal(finalized, false);
  score.reviewedAt = now;
  assert.equal((await service.finalize("evaluation", admin))?.finalScore, 8);
  assert.equal(finalized, true);
});
