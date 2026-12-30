import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { NestFactory } from "@nestjs/core";
import { ConfigService } from "@nestjs/config";
import { QueueEvents, Worker } from "bullmq";
import { Redis } from "ioredis";
import { createVc12Harness } from "../../helpers/review-support.js";
import type { JobsService } from "../../../src/common/jobs/jobs.service.js";
import type { NotificationsService } from "../../../src/modules/notifications/notifications.service.js";

test("Phase 3 worker, PostgreSQL outbox và tiến trình biên dịch", { skip: !process.env.TEST_REDIS_URL, timeout: 180000 }, async t => {
  process.env.REDIS_URL = process.env.TEST_REDIS_URL;
  process.env.BACKGROUND_JOBS_ENABLED = "false";
  const h = await createVc12Harness({ url: process.env.PHASE3_TEST_DATABASE_URL, name: "phase3_test" });
  const dist = new URL("../../../dist/", import.meta.url);
  const { JobsService: JobsToken } = await import(new URL("common/jobs/jobs.service.js", dist).href);
  const { WorkerModule } = await import(new URL("worker/worker.module.js", dist).href);
  const { NotificationsService: NoticeToken } = await import(new URL("modules/notifications/notifications.service.js", dist).href);
  const jobs = h.app.get<JobsService>(JobsToken);
  try {
    await t.test("WorkerModule khởi động 5 consumer, 8 scheduler và gọi mọi maintenance trên PG", async () => {
      const context = await NestFactory.createApplicationContext(WorkerModule, { logger: false, abortOnError: false });
      try {
        const workerJobs = context.get<JobsService>(JobsToken);
        const all = await Promise.all(["period-scan", "notification-dispatch", "credential-dispatch", "maintenance"].map(name => workerJobs.queue(name as never).getJobSchedulers()));
        assert.equal(all.flat().length, 8);
        for (const name of ["cleanup-tokens", "cleanup-evidences", "cleanup-import-sessions", "cleanup-report-orphans", "warm-cache"]) {
          const events = new QueueEvents("maintenance", { connection: jobs.connection(), prefix: jobs.prefix });
          events.on("error", () => {}); await events.waitUntilReady();
          try {
            const job = await jobs.queue("maintenance").add(name, {});
            await job.waitUntilFinished(events, 30000);
          } finally { await events.close(); }
        }
      } finally {
        await context.close();
        for (const name of ["period-scan", "notification-dispatch", "credential-dispatch", "maintenance"] as const) {
          for (const scheduler of await jobs.queue(name).getJobSchedulers()) await jobs.queue(name).removeJobScheduler(scheduler.key);
          await jobs.queue(name).drain(true);
        }
      }
    });

    await t.test("hai consumer gửi mỗi outbox một lần và retry khi dispatch ném lỗi", async () => {
      let sends = 0; let attempts = 0;
      const config = h.app.get(ConfigService);
      const workerConfig = new ConfigService({ EMAIL_ENABLED: true, NOTIFICATION_WORKER_CONCURRENCY: 1, WORKER_BUDGET_MS: 1000 });
      const provider = { channel: "EMAIL", resolveRecipient: async () => true, send: async () => { sends++; return { kind: "sent" }; } };
      const services = [0, 1].map(() => new NoticeToken(h.prisma, workerConfig, [provider], h.audit) as NotificationsService);
      const events = new QueueEvents("notification-dispatch", { connection: jobs.connection(), prefix: jobs.prefix });
      events.on("error", () => {}); await events.waitUntilReady();
      const workers = services.map(service => {
        const worker = new Worker("notification-dispatch", async () => {
          attempts++;
          if (attempts === 1) throw new Error("Lỗi tạm thời trước dispatch");
          return service.dispatchPending();
        }, { connection: jobs.connection(), prefix: jobs.prefix });
        worker.on("error", () => {}); return worker;
      });
      try {
        const dedupeKey = `phase3-${randomUUID()}`;
        await h.prisma.$transaction(tx => h.notifications.enqueueMany(tx, [{ userId: h.adminId, type: "PHASE3_TEST", title: "Kiểm worker", body: "Thông báo kiểm PostgreSQL", dedupeKey, channels: ["EMAIL"] }]));
        const first = await jobs.queue("notification-dispatch").add("notification-dispatch", {});
        const second = await jobs.queue("notification-dispatch").add("notification-dispatch", {});
        await Promise.all([first.waitUntilFinished(events, 20000), second.waitUntilFinished(events, 20000)]);
        assert.equal(attempts, 3); assert.equal(sends, 1);
        assert.equal(await h.prisma.notification.count({ where: { dedupeKey } }), 1);
        assert.equal(await h.prisma.notificationDelivery.count({ where: { notification: { dedupeKey }, status: "SENT" } }), 1);
        assert.equal(config.get<boolean>("BACKGROUND_JOBS_ENABLED"), false);
      } finally { await Promise.all(workers.map(worker => worker.close())); await events.close(); }
    });

    // Windows không chuyển SIGTERM cho Node; vòng đời signal được chạy trên Linux CI/Compose.
    if (process.platform !== "win32") await t.test("node dist/worker.js nhận SIGTERM và thoát sạch", async () => {
      const prefix = `test-process-${randomUUID()}`;
      const child = spawn(process.execPath, ["dist/worker.js"], { env: { ...process.env, QUEUE_PREFIX: prefix }, stdio: ["ignore", "pipe", "pipe"] });
      let output = ""; child.stdout.on("data", chunk => { output += chunk; }); child.stderr.on("data", () => {});
      const exited = new Promise<{ code: number | null; signal: string | null }>(resolve => child.once("exit", (code, signal) => resolve({ code, signal })));
      try {
        for (let attempt = 0; attempt < 100 && !output.includes("Đã đăng ký 8 scheduler"); attempt++) {
          assert.equal(child.exitCode, null); await sleep(100);
        }
        assert.match(output, /Đã đăng ký 8 scheduler/);
        child.kill("SIGTERM");
        const result = await Promise.race([exited, sleep(15000).then(() => { throw new Error("Worker chưa thoát sạch"); })]);
        assert.ok(result.code === 0 || result.signal === "SIGTERM");
      } finally {
        if (child.exitCode === null && child.signalCode === null) { child.kill("SIGKILL"); await exited; }
        const client = new Redis(process.env.TEST_REDIS_URL!); client.on("error", () => {});
        try {
          let cursor = "0";
          do {
            const [next, keys] = await client.scan(cursor, "MATCH", `${prefix}:*`, "COUNT", 200); cursor = next;
            if (keys.length) await client.unlink(...keys);
          } while (cursor !== "0");
        } finally { client.disconnect(); }
      }
    });
  } finally { await h.app.close(); }
});
