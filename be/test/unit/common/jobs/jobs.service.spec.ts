import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { QueueEvents, Worker } from "bullmq";
import type { Redis } from "ioredis";
import { JobsService, QUEUES } from "../../../../src/common/jobs/jobs.service.js";
import { MetricsService } from "../../../../src/common/services/metrics.service.js";
import { registerSchedulers, SCHEDULERS } from "../../../../src/worker/schedulers.js";

test("không có Redis thì không tạo queue và vẫn đóng sạch", async () => {
  const config = new ConfigService({ REDIS_URL: "" });
  const jobs = new JobsService(config, new MetricsService(config));
  jobs.onModuleInit(); assert.equal(jobs.enabled, false);
  assert.throws(() => jobs.connection(), /chưa sẵn sàng/);
  await jobs.onModuleDestroy();
});

test("Redis thật: scheduler idempotent, retry có backoff, close chờ job đang chạy", { skip: !process.env.TEST_REDIS_URL, timeout: 30000 }, async () => {
  const config = new ConfigService({ REDIS_URL: process.env.TEST_REDIS_URL, QUEUE_PREFIX: `test-${randomUUID()}`, REPORT_EXPORT_WAIT_MS: 150, METRICS_ENABLED: true });
  const metrics = new MetricsService(config); const jobs = new JobsService(config, metrics);
  const queue = jobs.queue("report-export");
  const events = new QueueEvents("report-export", { connection: jobs.connection(), prefix: jobs.prefix });
  events.on("error", () => {});
  let worker: Worker | undefined;
  try {
    await queue.waitUntilReady(); await events.waitUntilReady();
    await registerSchedulers(name => jobs.queue(name));
    await jobs.queue("maintenance").upsertJobScheduler("obsolete", { every: 60000 });
    await registerSchedulers(name => jobs.queue(name));
    const schedules = (await Promise.all(QUEUES.map(name => jobs.queue(name).getJobSchedulers()))).flat();
    assert.deepEqual(schedules.map(item => item.key).sort(), SCHEDULERS.map(item => item.id).sort());
    const data = { exportId: randomUUID(), actorId: randomUUID(), dto: { periodId: randomUUID(), reportType: "SUMMARY_ALL_UNITS", format: "XLSX" } } as const;
    await assert.rejects(jobs.exportReport(data), error => {
      assert.equal((error as { getStatus(): number }).getStatus(), 504); return true;
    });
    const queued = await queue.getJob(data.exportId); assert.ok(queued);
    let attempts = 0; let firstAt = 0; let secondAt = 0;
    worker = new Worker("report-export", async job => {
      attempts++;
      if (attempts === 1) { firstAt = Date.now(); throw new Error("Lỗi tạm thời kiểm retry"); }
      secondAt = Date.now(); await sleep(200); return { id: job.data.exportId };
    }, { connection: jobs.connection(), prefix: jobs.prefix, concurrency: 1 });
    worker.on("error", () => {});
    assert.deepEqual(await queued.waitUntilFinished(events, 10000), { id: data.exportId });
    assert.equal(attempts, 2); assert.ok(secondAt - firstAt >= 1900);
    let release!: () => void; let started!: () => void;
    const begun = new Promise<void>(resolve => { started = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    await worker.close();
    worker = new Worker("report-export", async () => { started(); await gate; return { id: "drained" }; }, { connection: jobs.connection(), prefix: jobs.prefix });
    worker.on("error", () => {});
    const active = await queue.add("report-export", {});
    const finished = active.waitUntilFinished(events, 10000);
    await begun;
    let closed = false; const closing = worker.close().then(() => { closed = true; });
    await sleep(50); assert.equal(closed, false); release();
    await closing; assert.deepEqual(await finished, { id: "drained" });
    await jobs.sample();
    assert.match(await metrics.registry.metrics(), /seminar_queue_jobs\{queue="report-export",state="waiting"\} 0/);
    const client = jobs.connection() as unknown as Redis;
    let cursor = "0";
    do {
      const [next, keys] = await client.scan(cursor, "MATCH", `${jobs.prefix}:*`, "COUNT", 200); cursor = next;
      for (const key of keys) assert.notEqual(await client.ttl(key), -1, key);
    } while (cursor !== "0");
  } finally {
    await worker?.close(); await events.close();
    for (const name of QUEUES) await jobs.queue(name).obliterate({ force: true });
    await jobs.onModuleDestroy(); metrics.onModuleDestroy();
  }
});
