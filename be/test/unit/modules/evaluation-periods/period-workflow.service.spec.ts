import assert from "node:assert/strict";
import { test } from "node:test";
import { PeriodWorkflowService } from "../../../../src/modules/evaluation-periods/period-workflow.service.js";
import { DeadlineCalculator } from "../../../../src/common/services/deadline-calculator.js";

/** Dựng snapshot tối thiểu để kiểm đầy đủ ma trận giai đoạn mà không giả transaction
 * Clock ở đúng deadline, các biến period/evaluation được sửa có chủ đích theo nhánh
 * Chỉ dùng GET options trong test này, kiểm transaction và race qua PostgreSQL riêng
 */
function fixture() {
  const clock = { now: () => new Date("2026-11-18T17:00:00Z") };
  const evaluation = {
    id: "evaluation", unit: { name: "Đơn vị" }, criterionScores: [] as { needsSupplement: boolean; criterion: { code: string; name: string }; criterionId: string; supplementNote: string }[], supplementRequestedAt: null as Date | null,
    status: "PENDING_REVIEW", firstReviewedAt: null as Date | null,
    supplementStartAt: null as Date | null, supplementDeadline: null as Date | null,
    finalizedAt: null as Date | null, finalizedById: null as string | null,
    finalScore: null as number | null, finalPercent: null as number | null, finalRating: null as string | null,
  };
  const period = {
    phase: "SETUP", publishedAt: new Date("2026-11-17T00:00:00Z") as Date | null,
    selfEvalStart: new Date("2026-11-18T00:00:00Z"), selfEvalDeadline: clock.now(), evaluations: [evaluation],
  };
  const prisma = { evaluationPeriod: { findUnique: async () => period } };
  // GET options không ghi trạng thái nên dependency reconcile không được gọi trong fixture này
  const service = new PeriodWorkflowService(prisma as never, {} as never, clock as never, new DeadlineCalculator(clock as never), {} as never, {} as never);
  return { service, clock, period, evaluation };
}

/** Kiểm giờ mở và nhánh bỏ lỡ toàn bộ cửa sổ mà không cho mở kỳ muộn
 * SETUP trước start bị chặn, đúng start cho SELF_EVAL, đúng hạn chỉ cho FIRST_REVIEW
 * Kỳ chưa công bố không có bất kỳ cạnh chuyển giai đoạn khả dụng nào
 */
test("đồ thị mở tự chấm dùng biên thời gian server và cho khóa kỳ bỏ lỡ giờ mở", async () => {
  const { service, clock, period } = fixture();
  period.selfEvalStart = new Date(clock.now().getTime() + 1);
  assert.equal((await service.options("period")).options.some((item) => item.allowed), false);
  period.selfEvalStart = clock.now();
  period.selfEvalDeadline = new Date(clock.now().getTime() + 1);
  assert.equal((await service.options("period")).options.find((item) => item.phase === "SELF_EVAL")?.allowed, true);
  period.selfEvalStart = new Date(clock.now().getTime() - 1);
  period.selfEvalDeadline = clock.now();
  assert.deepEqual((await service.options("period")).options.filter((item) => item.allowed).map((item) => item.phase), ["FIRST_REVIEW"]);
  period.publishedAt = null;
  assert.equal((await service.options("period")).options.some((item) => item.allowed), false);
});

/** Kiểm đường có/không bổ sung cùng điều kiện thẩm định và hạn đã lưu
 * Snapshot bổ sung tương lai vẫn khóa thẩm định cuối, đúng hạn cho phép reconcile
 * Không có snapshot hợp lệ thì không cho chuyển SUPPLEMENT chỉ bằng phase request
 */
test("giai đoạn cuối chờ thẩm định lần đầu và mọi vòng bổ sung kết thúc", async () => {
  const { service, clock, period, evaluation } = fixture();
  period.phase = "FIRST_REVIEW";
  assert.equal((await service.options("period")).options.some((item) => item.allowed), false);
  evaluation.firstReviewedAt = clock.now();
  assert.deepEqual((await service.options("period")).options.filter((item) => item.allowed).map((item) => item.phase), ["FINAL_REVIEW"]);
  evaluation.criterionScores.push({ needsSupplement: true, criterionId: "criterion", criterion: { code: "1", name: "Tiêu chí" }, supplementNote: "Bổ sung minh chứng" });
  const pending = await service.options("period");
  assert.deepEqual(pending.options.filter((item) => item.allowed).map((item) => item.phase), ["SUPPLEMENT"]);
  assert.equal(pending.pendingSupplements[0].criteria.length, 1);
  evaluation.status = "SUPPLEMENT_REQUESTED";
  evaluation.supplementRequestedAt = clock.now();
  evaluation.supplementStartAt = new Date(clock.now().getTime() + 1);
  evaluation.supplementDeadline = new Date(clock.now().getTime() + 1000);
  assert.equal((await service.options("period")).options.some((item) => item.allowed), false);
  period.phase = "SUPPLEMENT";
  assert.equal((await service.options("period")).options.some((item) => item.allowed), false);
  evaluation.supplementDeadline = clock.now();
  assert.equal((await service.options("period")).options.find((item) => item.phase === "FINAL_REVIEW")?.allowed, true);
});

/** Không chấp nhận trạng thái FINALIZED thiếu snapshot chốt và không mở lại CLOSED
 * Điểm 0 là kết quả hợp lệ, kiểm null thay vì truthy để không khóa hồ sơ đạt 0 điểm
 * Mọi đích chuyển từ CLOSED phải bị từ chối kể cả khi thời gian tự chấm còn mở
 */
test("đóng kỳ cần đủ kết quả cho mọi hồ sơ và giai đoạn đóng không được mở lại", async () => {
  const { service, clock, period, evaluation } = fixture();
  period.phase = "FINAL_REVIEW";
  evaluation.status = "FINALIZED";
  assert.equal((await service.options("period")).options.some((item) => item.allowed), false);
  Object.assign(evaluation, { finalizedAt: clock.now(), finalizedById: "admin", finalScore: 0, finalPercent: 0, finalRating: "FAIL" });
  assert.equal((await service.options("period")).options.find((item) => item.phase === "CLOSED")?.allowed, true);
  period.phase = "CLOSED";
  assert.equal((await service.options("period")).options.some((item) => item.allowed), false);
});

/** Preview giữ chính xác hai mốc có offset, không dịch thứ Bảy hoặc Chủ nhật */
test("preview lịch bổ sung tùy chọn trả hai mốc UTC", () => {
  const { service } = fixture();
  const result = service.previewSupplement("2026-11-21T23:30:00+07:00", "2026-11-22T08:15:00+07:00");
  assert.equal(result.supplementStartAt, "2026-11-21T16:30:00.000Z");
  assert.equal(result.supplementDeadline, "2026-11-22T01:15:00.000Z");
  assert.equal(result.policy, "ADMIN_DEFINED");
  assert.throws(() => service.previewSupplement("2026-11-21T08:00:00Z", "2026-11-21T08:00:00Z"));
});

test("mở bổ sung kiểm lịch chung sau khóa và kích hoạt toàn bộ danh sách cùng hạn", async () => {
  const { clock } = fixture();
  const now = clock.now();
  const period = { id: "period", name: "Kỳ", phase: "FIRST_REVIEW", publishedAt: now, selfEvalStart: new Date(+now - 1000), selfEvalDeadline: now, supplementHours: 48 };
  const rows = ["a", "b"].map((id) => ({ id, unitId: id, status: "PENDING_REVIEW", firstReviewedAt: now, supplementRequestedAt: null, criterionScores: [{ id: `score-${id}`, criterionId: id, needsSupplement: true, supplementNote: `Hướng dẫn ${id}`, selfScore: null, selfNote: null, adminScore: null, adminComment: null, reviewedAt: now, reviewedById: "admin", evidences: [], criterion: { code: id, name: id } }] }));
  const writes: Array<{ where: { id: string }; data: Record<string, unknown> }> = [];
  const notifications: unknown[] = []; const feedback: string[] = [];
  const tx = {
    $queryRaw: async () => [],
    evaluationPeriod: { findUnique: async () => period, update: async ({ data }: { data: object }) => ({ ...period, ...data }) },
    evaluation: { findMany: async () => rows, update: async (args: typeof writes[number]) => { writes.push(args); } },
    criterionScore: { update: async () => {} },
    statusHistory: { create: async () => {} },
    evaluationFeedback: { create: async ({ data }: { data: { content: string } }) => { feedback.push(data.content); } },
    user: { findMany: async () => [{ id: "unit-user" }] },
  };
  const prisma = { $transaction: async (callback: (value: typeof tx) => unknown) => callback(tx) };
  const service = new PeriodWorkflowService(prisma as never, { record: async () => {} } as never, clock as never, new DeadlineCalculator(clock as never), { notifyUser: async (_tx: unknown, value: unknown) => { notifications.push(value); }, enqueueMany: async () => {} } as never, { databaseNow: async () => now } as never);
  await assert.rejects(service.transition("period", "SUPPLEMENT", "admin", new Date(+now - 1).toISOString(), new Date(+now + 1800000).toISOString()), /quá khứ/);
  await assert.rejects(service.transition("period", "SUPPLEMENT", "admin"));
  assert.equal(writes.length, 0);
  rows[1].firstReviewedAt = null as never;
  await assert.rejects(service.transition("period", "SUPPLEMENT", "admin", now.toISOString(), new Date(+now + 1800000).toISOString()), /mọi hồ sơ/);
  assert.equal(writes.length, 0);
  rows[1].firstReviewedAt = now;
  const result = await service.transition("period", "SUPPLEMENT", "admin", now.toISOString(), new Date(+now + 1800000).toISOString());
  assert.equal(result.phase, "SUPPLEMENT");
  assert.deepEqual(writes.map((item) => item.where.id), ["a", "b"]);
  for (const item of writes) {
    assert.equal(item.data.status, "SUPPLEMENT_REQUESTED");
    assert.equal(+(item.data.supplementStartAt as Date), +now);
    assert.equal(+(item.data.supplementDeadline as Date), +now + 1800000);
  }
  assert.deepEqual(feedback, ["Mã a - Hướng dẫn a", "Mã b - Hướng dẫn b"]);
  assert.equal(notifications.length, 2);
});

test("lịch Việt Nam cùng ngày, 30 phút, qua đêm, 72 giờ cuối tuần", () => {
  const { service } = fixture();
  for (const [start,end,mins] of [
    ["2026-11-21T08:30:00+07:00","2026-11-21T16:45:00+07:00",495],
    ["2026-11-21T23:45:00+07:00","2026-11-22T00:15:00+07:00",30],
    ["2026-11-20T12:05:00+07:00","2026-11-23T12:05:00+07:00",4320],
  ] as const) {
    const actual = service.previewSupplement(start,end);
    assert.equal(Date.parse(actual.supplementDeadline)-Date.parse(actual.supplementStartAt),mins*60000);
  }
});
