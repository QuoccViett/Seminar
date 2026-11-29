import { GatewayTimeoutException, HttpException, Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Queue, QueueEvents, type ConnectionOptions, type JobsOptions } from "bullmq";
import { Redis } from "ioredis";
import { MetricsService } from "../services/metrics.service.js";
import { queueMode } from "./job-mode.js";
import type { CreateReportExportDto } from "../../modules/exports/dto/create-report-export.dto.js";
import { ERROR_MESSAGES } from "../constants/error-messages.js";

export const QUEUES = ["period-scan", "notification-dispatch", "credential-dispatch", "maintenance", "report-export"] as const;
export type QueueName = typeof QUEUES[number];
export type ReportJob = { exportId: string; actorId: string; dto: CreateReportExportDto };
export const JOB_OPTIONS: JobsOptions = {
  attempts: 5, backoff: { type: "exponential", delay: 2000 },
  removeOnComplete: { age: 3600, count: 1000 }, removeOnFail: { age: 604800 },
};

/** Kết nối BullMQ độc lập với session/cache, không ghi URL hoặc dữ liệu job vào log. */
@Injectable()
export class JobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(JobsService.name);
  private redis?: Redis;
  private events?: QueueEvents;
  private readonly queues = new Map<QueueName, Queue>();
  private timer?: ReturnType<typeof setInterval>;
  private sampling = false;
  private drainer?: () => Promise<void>;
  private draining?: Promise<void>;
  readonly enabled: boolean;
  readonly prefix: string;

  constructor(@Inject(ConfigService) private readonly config: ConfigService,
    @Inject(MetricsService) private readonly metrics: MetricsService) {
    this.enabled = queueMode(config);
    this.prefix = config.get<string>("QUEUE_PREFIX") ?? "seminar";
  }

  /** Tạo kết nối lười để Redis lỗi không ngăn API khởi động hoặc phục vụ hồ sơ. */
  connection(): ConnectionOptions {
    if (!this.enabled) throw this.unavailable();
    if (!this.redis) {
      this.redis = new Redis(this.config.getOrThrow<string>("REDIS_URL"), {
        maxRetriesPerRequest: null, connectTimeout: 2000, enableOfflineQueue: false,
      });
      this.redis.on("error", () => { /* Không ghi lỗi chứa địa chỉ hoặc thông tin xác thực. */ });
    }
    return this.redis as unknown as ConnectionOptions;
  }

  queue(name: QueueName): Queue {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = new Queue(name, { connection: this.connection(), prefix: this.prefix, defaultJobOptions: JOB_OPTIONS });
      queue.on("error", () => { /* Lỗi đã được chuẩn hóa tại ranh giới API/worker. */ });
      this.queues.set(name, queue);
    }
    return queue;
  }

  registerDrainer(drainer: () => Promise<void>): void { this.drainer = drainer; }
  drain(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    return this.draining ??= this.drainer?.() ?? Promise.resolve();
  }

  onModuleInit(): void {
    if (!this.enabled) return;
    this.connection();
    this.timer = setInterval(() => { void this.sample(); }, 10_000);
    this.timer.unref();
  }

  /** Lấy số lượng theo queue ở cả API và worker; không ghi nhãn theo người dùng hoặc job. */
  async sample(): Promise<void> {
    if (this.sampling) return;
    this.sampling = true;
    try {
      for (const name of QUEUES) {
        const counts = await this.queue(name).getJobCounts("waiting", "active", "delayed", "failed");
        for (const state of ["waiting", "active", "delayed", "failed"] as const) this.metrics.setJobCount(name, state, counts[state] ?? 0);
        const duration = await this.redis!.hmget(`${this.prefix}:worker-duration:${name}`, "sum", "count");
        this.metrics.setWorkerDuration(name, "sum", Number(duration[0] ?? 0));
        this.metrics.setWorkerDuration(name, "count", Number(duration[1] ?? 0));
      }
      await this.expireKeys();
    } catch { this.logger.warn("Chưa lấy được số đo hàng đợi; hệ thống sẽ thử lại"); }
    finally { this.sampling = false; }
  }

  /** Chia sẻ số đo thời lượng cho endpoint metrics của API, không mở HTTP ở worker. */
  async recordJob(name: QueueName, milliseconds: number): Promise<void> {
    this.metrics.observeJob(name, milliseconds);
    if (!this.redis || this.redis.status !== "ready") return;
    try {
      const key = `${this.prefix}:worker-duration:${name}`;
      await this.bounded(this.redis.multi().hincrbyfloat(key, "sum", milliseconds / 1000).hincrby(key, "count", 1).expire(key, 2592000).exec());
    } catch { /* Metrics không được làm job đã thành công bị retry. */ }
  }

  /** Chờ hoàn tất giữ contract đồng bộ; hết hạn không hủy công việc đã lưu. */
  async exportReport(data: ReportJob): Promise<{ id: string }> {
    try {
      const connection = this.connection();
      if (this.redis?.status !== "ready") throw this.unavailable();
      await this.bounded(this.redis.ping());
      if (!this.events) {
        this.events = new QueueEvents("report-export", { connection, prefix: this.prefix });
        this.events.on("error", () => { /* Tránh in dữ liệu Redis. */ });
      }
      await this.bounded(this.events.waitUntilReady());
      const job = await this.bounded(this.queue("report-export").add("report-export", data, { jobId: data.exportId }));
      await this.bounded(this.expireKeys());
      let disconnected: (() => void) | undefined;
      try {
        return await Promise.race([
          job.waitUntilFinished(this.events, this.config.get<number>("REPORT_EXPORT_WAIT_MS") ?? 110_000),
          new Promise<never>((_, reject) => { disconnected = () => reject(this.unavailable()); this.redis!.once("close", disconnected); }),
        ]) as { id: string };
      } catch (error) {
        if (error instanceof Error && /timed out/i.test(error.message)) throw new GatewayTimeoutException({
          code: "REPORT_EXPORT_TIMEOUT", message: "Báo cáo đang tiếp tục được xử lý. Vui lòng kiểm tra lại danh sách báo cáo sau.", details: [],
        });
        let reason: { status?: number; code?: string } = {};
        try { reason = JSON.parse(error instanceof Error ? error.message : "{}"); } catch { /* Không phản chiếu lỗi BullMQ. */ }
        if (reason.status && [400, 403, 404, 500, 503].includes(reason.status) && reason.code && ERROR_MESSAGES[reason.code]) {
          throw new HttpException({ code: reason.code, message: ERROR_MESSAGES[reason.code], details: [] }, reason.status);
        }
        throw this.unavailable();
      } finally { if (disconnected) this.redis.off("close", disconnected); }
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw this.unavailable();
    }
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({ code: "REPORT_QUEUE_UNAVAILABLE", message: "Hàng đợi xuất báo cáo chưa sẵn sàng, vui lòng thử lại.", details: [] });
  }

  /** Gia hạn namespace BullMQ bằng SCAN; metadata bền vững có TTL 30 ngày trượt. */
  async expireKeys(): Promise<void> {
    if (!this.redis || this.redis.status !== "ready") return;
    let cursor = "0";
    do {
      const page = await this.redis.scan(cursor, "MATCH", `${this.prefix}:*`, "COUNT", 200);
      cursor = page[0];
      const pipeline = this.redis.pipeline();
      for (const key of page[1]) pipeline.eval("local ttl=redis.call('TTL',KEYS[1]); if ttl==-1 or ttl>604800 then return redis.call('EXPIRE',KEYS[1],2592000) end return 0", 1, key);
      if (page[1].length) await pipeline.exec();
    } while (cursor !== "0");
  }

  private async bounded<T>(operation: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([operation, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(this.unavailable()), 2500); })]);
    } finally { if (timer) clearTimeout(timer); }
  }

  /** Đóng listener/queue trước kết nối; không chờ vô hạn khi Redis đang mất kết nối. */
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.drain();
    await this.events?.close();
    await Promise.all([...this.queues.values()].map(queue => queue.close()));
    this.redis?.disconnect();
  }
}
