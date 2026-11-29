import { Global, Module } from "@nestjs/common";
import { JobsService } from "./jobs.service.js";

/** API chỉ đăng ký producer; processor thuộc WorkerModule. */
@Global()
@Module({ providers: [JobsService], exports: [JobsService] })
export class JobsModule {}
