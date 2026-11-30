import { type DynamicModule, Module } from "@nestjs/common";
import { RuntimeModule } from "../config/runtime.module.js";
import { SchedulerModule } from "../modules/scheduler/scheduler.module.js";
import { NotificationsModule } from "../modules/notifications/notifications.module.js";
import { EvidencesModule } from "../modules/evidences/evidences.module.js";
import { UsersModule } from "../modules/users/users.module.js";
import { ExportsModule } from "../modules/exports/exports.module.js";
import { DashboardModule } from "../modules/dashboard/dashboard.module.js";
import { JobProcessors } from "./job-processors.service.js";
import { WorkerRunner, STANDALONE_WORKER } from "./worker-runner.service.js";

/** Consumer là provider của Nest: mặc định chạy cùng HTTP, dùng chung DB và storage. */
@Module({})
export class BackgroundTasksModule {
  static register(standalone = false): DynamicModule {
    return {
      module: BackgroundTasksModule,
      imports: [RuntimeModule, SchedulerModule, NotificationsModule, EvidencesModule, UsersModule, ExportsModule, DashboardModule],
      providers: [JobProcessors, { provide: STANDALONE_WORKER, useValue: standalone }, WorkerRunner],
      exports: [WorkerRunner],
    };
  }
}
