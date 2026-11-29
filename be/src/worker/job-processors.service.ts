import { HttpException, Inject, Injectable } from "@nestjs/common";
import type { Job, Queue } from "bullmq";
import { PrismaService } from "../prisma/prisma.service.js";
import { SchedulerService } from "../modules/scheduler/scheduler.service.js";
import { NotificationsService } from "../modules/notifications/notifications.service.js";
import { CredentialDispatchService } from "../modules/notifications/credential-dispatch.service.js";
import { EvidencesService } from "../modules/evidences/evidences.service.js";
import { UserImportService } from "../modules/users/user-import.service.js";
import { ExportsService } from "../modules/exports/exports.service.js";
import { DashboardService } from "../modules/dashboard/dashboard.service.js";
import { RuntimeCache } from "../common/services/runtime-cache.service.js";
import { serializeApiValue } from "../common/interceptors/api-serialization.interceptor.js";
import type { QueueName, ReportJob } from "../common/jobs/jobs.service.js";

/** Adapter mỏng dùng lại outbox/khóa PostgreSQL; lỗi được ném để BullMQ thử lại. */
@Injectable()
export class JobProcessors {
  constructor(
    @Inject(SchedulerService) private readonly scheduler: SchedulerService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(CredentialDispatchService) private readonly credentials: CredentialDispatchService,
    @Inject(EvidencesService) private readonly evidences: EvidencesService,
    @Inject(UserImportService) private readonly imports: UserImportService,
    @Inject(ExportsService) private readonly exports: ExportsService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(DashboardService) private readonly dashboard: DashboardService,
    @Inject(RuntimeCache) private readonly cache: RuntimeCache,
  ) {}

  /** Bỏ lượt định kỳ đã cũ nếu có ít nhất hai lượt mới cùng loại chờ phía sau. */
  async process(queue: QueueName, job: Job, source: Queue): Promise<unknown> {
    if (queue === "report-export") {
      try { return await this.exports.generate(job.data as ReportJob); }
      catch (error) {
        const status = error instanceof HttpException ? error.getStatus() : 500;
        const body = error instanceof HttpException ? error.getResponse() : null;
        const code = body && typeof body === "object" && "code" in body ? body.code : "INTERNAL_ERROR";
        throw new Error(JSON.stringify({ status, code }));
      }
    }
    const pending = await source.getJobs(["waiting", "delayed"], 0, -1);
    if (pending.filter(item => item.name === job.name && item.id !== job.id).length > 1) return { skipped: true };
    switch (job.name) {
      case "period-scan": {
        const result = await this.scheduler.run();
        if (result.failed) throw new Error("Quét kỳ chưa hoàn tất; cần thử lại");
        return result;
      }
      case "notification-dispatch": return this.notifications.dispatchPending();
      case "credential-dispatch": return this.credentials.dispatchPending();
      case "cleanup-tokens": return this.scheduler.cleanupTokens();
      case "cleanup-evidences": return this.evidences.cleanup();
      case "cleanup-import-sessions": return this.imports.purgeExpiredSessions();
      case "cleanup-report-orphans": return this.exports.cleanupOrphans();
      case "warm-cache": return this.warmCache();
      default: throw new Error("Loại công việc nền chưa được hỗ trợ");
    }
  }

  /** Chỉ làm nóng cấu hình công bố và dashboard ADMIN; không cache hồ sơ riêng. */
  async warmCache(): Promise<void> {
    const periods = await this.prisma.evaluationPeriod.findMany({ where: { publishedAt: { not: null }, phase: { in: ["SETUP", "SELF_EVAL", "FIRST_REVIEW", "FINAL_REVIEW"] } }, select: { id: true } });
    for (const period of periods) {
      await this.cache.remember(`period:${period.id}:cfg`, 600_000, async () => ({
        criteria: await this.prisma.criterion.findMany({ where: { periodId: period.id }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] }),
        ratingThresholds: await this.prisma.ratingThreshold.findMany({ where: { periodId: period.id } }),
      }));
      await this.cache.remember(`dashboard:/api/v1/admin/dashboard?periodId=${period.id}`, this.cache.ttl("dashboard"), async () => serializeApiValue(await this.dashboard.getOverview(period.id)));
    }
  }
}
