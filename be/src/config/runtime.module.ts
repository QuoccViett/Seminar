import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import * as path from "node:path";
import { validateEnvironment } from "./env.validation.js";
import { RedisModule } from "../common/redis/redis.module.js";
import { JobsModule } from "../common/jobs/jobs.module.js";
import { MetricsModule } from "../health/metrics.module.js";
import { PrismaModule } from "../prisma/prisma.module.js";
import { CommonModule } from "../common/common.module.js";

/** Hạ tầng dùng chung cho HTTP và consumer; không phụ thuộc AppModule. */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === "test",
      envFilePath: [path.resolve(process.cwd(), ".env"), path.resolve(process.cwd(), "be/.env")],
      validate: validateEnvironment,
    }),
    MetricsModule, RedisModule, JobsModule, PrismaModule, CommonModule,
  ],
})
export class RuntimeModule {}
