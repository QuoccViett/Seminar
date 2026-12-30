import "reflect-metadata";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { Redis } from "ioredis";
import { createVc12Harness } from "../../helpers/review-support.js";
import { readReportExcel, readReportPdf, readReportWord } from "../../helpers/report-files.js";
import type { WorkerRunner } from "../../../src/worker/worker-runner.service.js";
import type { JobsService } from "../../../src/common/jobs/jobs.service.js";
import type { JobProcessors } from "../../../src/worker/job-processors.service.js";

test("một backend HTTP tự chạy BullMQ, tạo/tải báo cáo và drain trước khi đóng DB", { skip: !process.env.TEST_REDIS_URL, timeout: 120000 }, async t => {
  Object.assign(process.env, {
    REDIS_URL: process.env.TEST_REDIS_URL, BACKGROUND_QUEUE_ENABLED: "true", BACKGROUND_JOBS_ENABLED: "false",
    REPORT_EXPORT_PROVIDER: "local", MALWARE_SCAN_ENABLED: "false",
  });
  const h = await createVc12Harness({ url: process.env.PHASE3_TEST_DATABASE_URL, name: "phase3_test" }, "embedded");
  const dist = new URL("../../../dist/", import.meta.url);
  const { WorkerRunner: RunnerToken } = await import(new URL("worker/worker-runner.service.js", dist).href);
  const { JobsService: JobsToken } = await import(new URL("common/jobs/jobs.service.js", dist).href);
  const { JobProcessors: ProcessorsToken } = await import(new URL("worker/job-processors.service.js", dist).href);
  const runner = h.app.get<WorkerRunner>(RunnerToken);
  const jobs = h.app.get<JobsService>(JobsToken);
  let closed = false;
  try {
    await t.test("HTTP health xác nhận consumer chạy cùng API và chỉ có tám lịch", async () => {
      const health = await fetch(`${h.base}/api/v1/health`);
      assert.equal(health.status, 200);
      const state = await health.json() as { worker: string; redis: string };
      assert.equal(state.worker, "running"); assert.equal(state.redis, "up");
      assert.equal(runner.workers.length, 5);
      assert.equal(h.reportWorker, undefined, "không khởi động consumer phụ của harness");
      const schedules = await Promise.all(["period-scan", "notification-dispatch", "credential-dispatch", "maintenance"].map(name => jobs.queue(name as never).getJobSchedulers()));
      assert.equal(schedules.flat().length, 8);
    });
    await t.test("XLSX/PDF/DOCX tạo qua API, tải được bytes và vẫn chặn UNIT", async () => {
      const sample = await h.scenario();
      for (const format of ["XLSX", "PDF", "DOCX"] as const) {
        const response = await fetch(`${h.base}/api/v1/admin/reports/exports`, {
          method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${h.adminToken}` },
          body: JSON.stringify({ periodId: sample.periodId, reportType: format === "XLSX" ? "SUMMARY_ALL_UNITS" : "UNIT_APPRAISAL_MINUTES", format,
            ...(format === "XLSX" ? {} : { evaluationId: sample.records[0].evaluationId }) }),
        });
        assert.equal(response.status, 201, await response.clone().text());
        const report = await response.json() as { status: string; downloadUrl: string; storagePath?: string };
        assert.equal(report.status, "READY"); assert.equal(report.storagePath, undefined);
        const downloaded = await fetch(`${h.base}${report.downloadUrl}`, { headers: { authorization: `Bearer ${h.adminToken}` } });
        assert.equal(downloaded.status, 200);
        const bytes = Buffer.from(await downloaded.arrayBuffer());
        assert.ok(bytes.length > 100);
        if (format === "XLSX") await readReportExcel(bytes);
        else if (format === "PDF") await readReportPdf(bytes);
        else await readReportWord(bytes);
        assert.equal((await fetch(`${h.base}${report.downloadUrl}`, { headers: { authorization: `Bearer ${sample.records[0].token}` } })).status, 403);
        assert.equal((await fetch(`${h.base}${report.downloadUrl}`)).status, 401);
      }
    });
    await t.test("shutdown chờ job đang chạy và giữ DB mở đến lúc hoàn tất", async () => {
      const processors = h.app.get<JobProcessors>(ProcessorsToken);
      const original = processors.process.bind(processors);
      let databaseAvailable = false;
      let release!: () => void; let started!: () => void;
      const hold = new Promise<void>(resolve => { release = resolve; });
      const active = new Promise<void>(resolve => { started = resolve; });
      t.mock.method(processors, "process", async (...args: Parameters<JobProcessors["process"]>) => {
        if (args[1].name !== "embedded-shutdown-test") return original(...args);
        started(); await hold;
        await h.prisma.$queryRaw`SELECT 1`;
        databaseAvailable = true;
        return { databaseAvailable: true };
      });
      await jobs.queue("maintenance").add("embedded-shutdown-test", {});
      await Promise.race([active, sleep(10000).then(() => { throw new Error("Consumer không nhận job"); })]);
      let finished = false;
      const closing = h.app.close().then(() => { finished = true; closed = true; });
      try { await sleep(50); assert.equal(finished, false); }
      finally { release(); await closing; }
      assert.equal(databaseAvailable, true, "job vẫn truy vấn DB thành công trong lúc shutdown");
      assert.equal(runner.getStatus(), "stopped");
      assert.ok(runner.workers.every(worker => !worker.isRunning()));
    });
  } finally {
    if (!closed) await h.app.close();
    const client = new Redis(process.env.TEST_REDIS_URL!); client.on("error", () => {});
    try {
      let cursor = "0";
      do {
        const page = await client.scan(cursor, "MATCH", `${jobs.prefix}:*`, "COUNT", 200); cursor = page[0];
        if (page[1].length) await client.unlink(...page[1]);
      } while (cursor !== "0");
    } finally { client.disconnect(); }
  }
});
