import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { SchedulerService } from "../../../../src/modules/scheduler/scheduler.service.js";
import { NotificationsService } from "../../../../src/modules/notifications/notifications.service.js";
import { CredentialDispatchService } from "../../../../src/modules/notifications/credential-dispatch.service.js";
import { EvidencesService } from "../../../../src/modules/evidences/evidences.service.js";
import { UserImportService } from "../../../../src/modules/users/user-import.service.js";
import { ExportsService } from "../../../../src/modules/exports/exports.service.js";
import { legacyJobsEnabled, queueMode } from "../../../../src/common/jobs/job-mode.js";

test("quy tắc queue và timer dự phòng áp dụng cho cả sáu service", async t => {
  for (const redis of ["", "redis://127.0.0.1:6379"]) for (const queue of [true, false]) for (const background of [true, false]) {
    const config = new ConfigService({ REDIS_URL: redis, BACKGROUND_QUEUE_ENABLED: queue, BACKGROUND_JOBS_ENABLED: background, STORAGE_ENABLED: true });
    const expected = !(redis && queue) && background;
    assert.equal(queueMode(config), Boolean(redis && queue)); assert.equal(legacyJobsEnabled(config), expected);
    for (const Service of [SchedulerService, NotificationsService, CredentialDispatchService, EvidencesService, UserImportService, ExportsService]) {
      let intervals = 0; let calls = 0;
      const mockTimer = t.mock.method(globalThis, "setInterval", () => { intervals++; return { unref() {} } as never; });
      const service = Object.assign(Object.create(Service.prototype), {
        config, run: async () => { calls++; }, cleanup: async () => { calls++; },
        dispatchPending: async () => { calls++; }, cleanupOrphans: async () => { calls++; }, purgeExpiredSessions: async () => { calls++; },
      });
      service.onModuleInit();
      assert.equal(intervals, expected ? 1 : 0, `${Service.name}, redis=${Boolean(redis)}, queue=${queue}, background=${background}`);
      if (!expected) assert.equal(calls, 0);
      mockTimer.mock.restore();
    }
  }
});
