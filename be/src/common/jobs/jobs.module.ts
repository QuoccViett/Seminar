import { Global, Module } from "@nestjs/common";
import { JobsService } from "./jobs.service.js";

/** Producer dùng chung; consumer do BackgroundTasksModule đăng ký theo chế độ chạy. */
@Global()
@Module({ providers: [JobsService], exports: [JobsService] })
export class JobsModule {}
