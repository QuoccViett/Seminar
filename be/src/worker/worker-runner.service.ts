import { BeforeApplicationShutdown, Inject, Injectable, Logger, OnModuleInit, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Worker } from "bullmq";
import { JobsService, QUEUES } from "../common/jobs/jobs.service.js";
import { JobProcessors } from "./job-processors.service.js";
import { registerSchedulers, SCHEDULERS } from "./schedulers.js";

export const STANDALONE_WORKER = Symbol("STANDALONE_WORKER");
export type WorkerStatus = "disabled" | "external" | "starting" | "running" | "stopped";

/** Đóng consumer trước vòng đời hủy Prisma/Redis, dù chạy chung HTTP hay riêng. */
@Injectable()
export class WorkerRunner implements OnModuleInit, BeforeApplicationShutdown {
  private readonly logger = new Logger(WorkerRunner.name);
  readonly workers: Worker[] = [];
  private status: WorkerStatus = "disabled";
  constructor(@Inject(JobsService) private readonly jobs: JobsService,
    @Inject(JobProcessors) private readonly processors: JobProcessors,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Optional() @Inject(STANDALONE_WORKER) private readonly standalone = false) {}

  getStatus(): WorkerStatus { return this.status; }

  async onModuleInit(): Promise<void> {
    if (!this.standalone) {
      if (!this.jobs.enabled) return;
      if (this.config.get<string>("BACKGROUND_WORKER_MODE") === "external") { this.status = "external"; return; }
    }
    if (!this.jobs.enabled) throw new Error("Worker cần REDIS_URL và BACKGROUND_QUEUE_ENABLED=true");
    this.status = "starting";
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
      this.status = "running";
      this.logger.log(`Đã đăng ký ${SCHEDULERS.length} scheduler và ${this.workers.length} queue`);
    } catch (error) { await this.beforeApplicationShutdown(); throw error; }
  }

  /** Ngừng nhận mới và chờ mọi job đang chạy hoàn tất trước khi ngắt tài nguyên. */
  async beforeApplicationShutdown(): Promise<void> {
    if (!this.workers.length) return;
    await this.jobs.drain();
    this.status = "stopped";
  }
}
