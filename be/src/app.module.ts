import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import * as path from "node:path";
import { AuthModule } from "./modules/auth/auth.module.js";
import { UsersModule } from "./modules/users/users.module.js";
import { UnitsModule } from "./modules/units/units.module.js";
import { EvaluationPeriodsModule } from "./modules/evaluation-periods/evaluation-periods.module.js";
import { CriteriaModule } from "./modules/criteria/criteria.module.js";
import { AuditLogsModule } from "./modules/audit-logs/audit-logs.module.js";
import { PrismaModule } from "./prisma/prisma.module.js";
import { validateEnvironment } from "./config/env.validation.js";
import { HealthController } from "./health/health.controller.js";
import { HttpLoggingMiddleware } from "./common/middleware/http-logging.middleware.js";
import { CommonModule } from "./common/common.module.js";
import { DashboardModule } from "./modules/dashboard/dashboard.module.js";
import { ExportsModule } from "./modules/exports/exports.module.js";
import { NotificationsModule } from "./modules/notifications/notifications.module.js";
import { EvaluationsModule } from "./modules/evaluations/evaluations.module.js";
import { EvidencesModule } from "./modules/evidences/evidences.module.js";
import { SchedulerModule } from "./modules/scheduler/scheduler.module.js";
import { RedisModule } from "./common/redis/redis.module.js";
import { MetricsModule } from "./health/metrics.module.js";
import { JobsModule } from "./common/jobs/jobs.module.js";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [
        path.resolve(process.cwd(), ".env"),
        path.resolve(process.cwd(), "be/.env"),
      ],
      validate: validateEnvironment,
    }),
    MetricsModule,
    RedisModule,
    JobsModule,
    PrismaModule,
    CommonModule,
    AuthModule,
    UsersModule,
    UnitsModule,
    EvaluationPeriodsModule,
    CriteriaModule,
    AuditLogsModule,
    DashboardModule,
    ExportsModule,
    NotificationsModule,
    // Nối API hồ sơ thật vào ứng dụng, dùng chung Auth và Prisma với các module đã có
    EvaluationsModule,
    // Nối storage private và minh chứng thật, dùng chung policy khóa hồ sơ của VC09
    EvidencesModule,
    // Chạy quét mốc kỳ bằng transaction và giữ quyền API độc lập với nhịp quét
    SchedulerModule,
  ],
  controllers: [HealthController],
  providers: [HttpLoggingMiddleware],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(HttpLoggingMiddleware).forRoutes("*");
  }
}
