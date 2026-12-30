import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { InternalServerErrorException } from "@nestjs/common";
import type { Job, Queue } from "bullmq";
import { JobProcessors } from "../../../src/worker/job-processors.service.js";
import type { QueueName } from "../../../src/common/jobs/jobs.service.js";

function fixture() {
  const calls: string[] = [];
  const call = (name: string, value: unknown = undefined) => async () => { calls.push(name); return value; };
  const prisma = {
    evaluationPeriod: { findMany: call("periods", [{ id: "period" }]) },
    criterion: { findMany: call("criteria", []) }, ratingThreshold: { findMany: call("thresholds", []) },
  };
  const scheduler = { run: call("scan", { failed: 0 }), cleanupTokens: call("tokens") };
  const notifications = { dispatchPending: call("notifications") };
  const exports = { cleanupOrphans: call("reports"), generate: call("export", { id: "export" }) };
  const processor = new JobProcessors(scheduler as never, notifications as never,
    { dispatchPending: call("credentials") } as never, { cleanup: call("evidences") } as never,
    { purgeExpiredSessions: call("imports") } as never, exports as never, prisma as never,
    { getOverview: call("overview", { total: 1 }) } as never,
    { remember: async (_key: string, _ttl: number, read: () => Promise<unknown>) => read(), ttl: () => 15000 } as never);
  return { processor, calls, scheduler, notifications, exports };
}
const source = { getJobs: async () => [] } as unknown as Queue;
const job = (name: string) => ({ name, id: "current", data: {} }) as Job;

test("mọi processor gọi đúng use-case và truyền kết quả report-export", async () => {
  for (const [queue, name, expected] of [
    ["period-scan", "period-scan", ["scan"]],
    ["notification-dispatch", "notification-dispatch", ["notifications"]],
    ["credential-dispatch", "credential-dispatch", ["credentials"]],
    ["maintenance", "cleanup-tokens", ["tokens"]],
    ["maintenance", "cleanup-evidences", ["evidences"]],
    ["maintenance", "cleanup-import-sessions", ["imports"]],
    ["maintenance", "cleanup-report-orphans", ["reports"]],
    ["maintenance", "warm-cache", ["periods", "criteria", "thresholds", "overview"]],
    ["report-export", "report-export", ["export"]],
  ] as const) {
    const f = fixture(); const result = await f.processor.process(queue, job(name), source);
    assert.deepEqual(f.calls, expected);
    if (queue === "report-export") assert.deepEqual(result, { id: "export" });
  }
});

test("lỗi service và quét kỳ thất bại được ném để BullMQ retry", async () => {
  const f = fixture();
  f.notifications.dispatchPending = async () => { throw new Error("DB chưa sẵn sàng"); };
  await assert.rejects(f.processor.process("notification-dispatch", job("notification-dispatch"), source), /DB chưa sẵn sàng/);
  f.scheduler.run = async () => ({ failed: 1 });
  await assert.rejects(f.processor.process("period-scan", job("period-scan"), source), /cần thử lại/);
  f.exports.generate = async () => { throw new InternalServerErrorException({ code: "INTERNAL_ERROR", message: "Nội dung giả lập cần giữ kín" }); };
  await assert.rejects(f.processor.process("report-export", job("report-export"), source), error => {
    assert.deepEqual(JSON.parse((error as Error).message), { status: 500, code: "INTERNAL_ERROR" }); return true;
  });
  await assert.rejects(f.processor.process("maintenance", job("unknown"), source), /chưa được hỗ trợ/);
});

test("bỏ lượt cũ theo tên job, không bỏ khi chỉ còn một lượt hoặc khác loại", async () => {
  for (const name of ["period-scan", "notification-dispatch", "credential-dispatch", "cleanup-tokens", "cleanup-evidences", "cleanup-import-sessions", "cleanup-report-orphans", "warm-cache"]) {
    const f = fixture();
    const queue: QueueName = name.startsWith("cleanup") || name === "warm-cache" ? "maintenance" : name as QueueName;
    assert.deepEqual(await f.processor.process(queue, job(name), { getJobs: async () => [{ name, id: "a" }, { name, id: "b" }] } as never), { skipped: true });
    assert.deepEqual(f.calls, []);
    await f.processor.process(queue, job(name), { getJobs: async () => [{ name, id: "a" }, { name: "different", id: "b" }] } as never);
    assert.ok(f.calls.length > 0);
  }
});
