import { BeforeApplicationShutdown, Inject, Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Worker } from "bullmq";
import { JobsService, QUEUES } from "../common/jobs/jobs.service.js";
import { JobProcessors } from "./job-processors.service.js";
import { registerSchedulers, SCHEDULERS } from "./schedulers.js";

/** Chỉ WorkerModule tạo consumer; đóng consumer trước vòng đời hủy Prisma/Redis. */
@Injectable()
export class WorkerRunner implements OnModuleInit, BeforeApplicationShutdown {
  private readonly logger = new Logger(WorkerRunner.name);
  readonly workers: Worker[] = [];
  constructor(@Inject(JobsService) private readonly jobs: JobsService,
    @Inject(JobProcessors) private readonly processors: JobProcessors,
    @Inject(ConfigService) private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    if (!this.jobs.enabled) throw new Error("Worker cần REDIS_URL và BACKGROUND_QUEUE_ENABLED=true");
    this.jobs.registerDrainer(() => Promise.all(this.workers.map(worker => worker.close())).then(() => undefined));
    try {
      for (const name of QUEUES) {
        const worker = new Worker(name, async job => {
          const started = Date.now();
          try { return await this.processors.process(name, job, this.jobs.queue(name)); }
          finally { await this.jobs.recordJob(name, Date.now() - started); }
        }, { connection: this.jobs.connection(), prefix: this.jobs.prefix,
          concurrency: name === "report-export" ? this.config.get<number>("REPORT_EXPORT_CONCURRENCY") ?? 2 : 1 });
        worker.on("error", () => this.logger.error(`Kết nối worker ${name} bị gián đoạn; hệ thống sẽ thử lại`));
        worker.on("failed", () => this.logger.error(`Công việc trong queue ${name} chưa hoàn tất`));
        this.workers.push(worker);
        await worker.waitUntilReady();
      }
      await registerSchedulers(name => this.jobs.queue(name));
      await this.jobs.expireKeys();
      this.logger.log(`Đã đăng ký ${SCHEDULERS.length} scheduler và ${this.workers.length} queue`);
    } catch (error) { await this.beforeApplicationShutdown(); throw error; }
  }

  /** Ngừng nhận mới và chờ mọi job đang chạy hoàn tất trước khi ngắt tài nguyên. */
  async beforeApplicationShutdown(): Promise<void> {
    await this.jobs.drain();
  }
}
