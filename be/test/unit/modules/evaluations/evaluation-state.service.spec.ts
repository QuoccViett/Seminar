import assert from "node:assert/strict";
import { test } from "node:test";
import type { Evaluation, EvaluationPeriod } from "../../../../src/generated/prisma/client.js";
import type { NotifyUserInput } from "../../../../src/modules/notifications/notifications.service.js";
import { EvaluationStateService } from "../../../../src/modules/evaluations/evaluation-state.service.js";

function fixture() {
  const notices: NotifyUserInput[] = [];
  const service = new EvaluationStateService({ record: async () => {}, recordMany: async () => {} } as never, {
    notifyUser: async (_tx: unknown, item: NotifyUserInput) => { notices.push(item); },
    deliverMany: async (_tx: unknown, items: NotifyUserInput[]) => { notices.push(...items); },
    enqueueMany: async (_tx: unknown, items: NotifyUserInput[]) => { notices.push(...items); },
  } as never);
  const tx = {
    evaluation: { update: async ({ data }: { data: object }) => ({ id: "evaluation", ...data }), updateMany: async () => ({ count: 1 }) },
    statusHistory: { create: async () => {}, createMany: async () => {} },
    user: { findMany: async () => [{ id: "admin", role: "ADMIN" }, { id: "unit-user", role: "UNIT", unitId: "unit" }] },
    unit: { findUnique: async () => ({ name: "Đơn vị kiểm thử" }) },
  };
  const evaluation = { id: "evaluation", periodId: "period", unitId: "unit", status: "DRAFT" } as Evaluation;
  const now = new Date("2026-12-01T12:00:00Z");
  const period = { id: "period", name: "Kỳ", publishedAt: now, selfEvalDeadline: now } as EvaluationPeriod;
  return { service, tx, notices, evaluation, period, now };
}

test("khóa tự động từng hồ sơ từ API chỉ thông báo trong hệ thống", async () => {
  const f = fixture();
  await f.service.reconcileInitial(f.tx as never, f.evaluation, f.period, f.now);
  assert.ok(f.notices.length);
  assert.ok(f.notices.every((item) => item.type === "EVALUATION_AUTO_LOCKED" && item.channels?.length === 0));
});

test("lô 205 hồ sơ tự khóa không tạo email riêng; thông báo bổ sung vẫn giữ kênh gửi", async () => {
  const f = fixture();
  const rows = Array.from({ length: 205 }, (_, i) => ({ ...f.evaluation, id: `eval-${i}` }));
  rows.push({ ...f.evaluation, id: "supplement", status: "SUPPLEMENT_REQUESTED", supplementDeadline: f.now });
  await f.service.reconcileExpiredMany(f.tx as never, rows, f.period, f.now);
  const locks = f.notices.filter((item) => item.type === "EVALUATION_AUTO_LOCKED");
  assert.equal(locks.length, 205);
  assert.ok(locks.every((item) => item.channels?.length === 0));
  const supplement = f.notices.filter((item) => item.type === "SUPPLEMENT_EXPIRED");
  assert.equal(supplement.length, 2);
  assert.ok(supplement.every((item) => item.channels === undefined));
  assert.ok(supplement.find(item => item.userId === "admin")?.emailEvent?.key);
});

test("đơn vị chủ động nộp vẫn gửi thông báo ngay", async () => {
  const f = fixture();
  await f.service.pendingReview(f.tx as never, f.evaluation, f.now, "unit-user", false);
  assert.ok(f.notices.every((item) => item.type === "EVALUATION_SUBMITTED" && item.channels === undefined));
  assert.ok(f.notices.every(item => item.emailEvent?.repeatable));
});
