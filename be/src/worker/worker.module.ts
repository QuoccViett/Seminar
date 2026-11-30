import { Module } from "@nestjs/common";
import { BackgroundTasksModule } from "./background-tasks.module.js";

/** Tùy chọn cho môi trường cần worker riêng; demo chỉ cần npm start. */
@Module({ imports: [BackgroundTasksModule.register(true)] })
export class WorkerModule {}
