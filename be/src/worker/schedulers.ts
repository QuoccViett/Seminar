import type { Queue, RepeatOptions } from "bullmq";
import { JOB_OPTIONS, type QueueName } from "../common/jobs/jobs.service.js";

export const SCHEDULERS: { id: string; queue: QueueName; repeat: RepeatOptions }[] = [
  { id: "period-scan", queue: "period-scan", repeat: { pattern: "* * * * *", tz: "UTC" } },
  { id: "notification-dispatch", queue: "notification-dispatch", repeat: { every: 5000 } },
  { id: "credential-dispatch", queue: "credential-dispatch", repeat: { every: 5000 } },
  { id: "cleanup-tokens", queue: "maintenance", repeat: { pattern: "*/30 * * * *", tz: "UTC" } },
  { id: "cleanup-evidences", queue: "maintenance", repeat: { pattern: "*/5 * * * *", tz: "UTC" } },
  { id: "cleanup-import-sessions", queue: "maintenance", repeat: { pattern: "*/15 * * * *", tz: "UTC" } },
  { id: "cleanup-report-orphans", queue: "maintenance", repeat: { pattern: "0 * * * *", tz: "UTC" } },
  { id: "warm-cache", queue: "maintenance", repeat: { pattern: "* * * * *", tz: "UTC" } },
];

/** Upsert theo ID ổn định; xóa lịch đã ngừng dùng trước khi đăng ký lại. */
export async function registerSchedulers(getQueue: (name: QueueName) => Queue): Promise<void> {
  for (const name of ["period-scan", "notification-dispatch", "credential-dispatch", "maintenance"] as const) {
    const queue = getQueue(name);
    const desired = SCHEDULERS.filter(item => item.queue === name);
    for (const old of await queue.getJobSchedulers()) {
      if (!desired.some(item => item.id === old.key)) await queue.removeJobScheduler(old.key);
    }
    for (const item of desired) await queue.upsertJobScheduler(item.id, item.repeat, { name: item.id, data: {}, opts: JOB_OPTIONS });
  }
}
