import { Module } from "@nestjs/common";
import { AppModule } from "../app.module.js";
import { JobProcessors } from "./job-processors.service.js";
import { WorkerRunner } from "./worker-runner.service.js";
import { SchedulerModule } from "../modules/scheduler/scheduler.module.js";
import { NotificationsModule } from "../modules/notifications/notifications.module.js";
import { EvidencesModule } from "../modules/evidences/evidences.module.js";
import { UsersModule } from "../modules/users/users.module.js";
import { ExportsModule } from "../modules/exports/exports.module.js";
import { DashboardModule } from "../modules/dashboard/dashboard.module.js";

/** Application context không mở HTTP; module nghiệp vụ dùng chung provider với API. */
@Module({ imports: [AppModule, SchedulerModule, NotificationsModule, EvidencesModule, UsersModule, ExportsModule, DashboardModule], providers: [JobProcessors, WorkerRunner] })
export class WorkerModule {}
