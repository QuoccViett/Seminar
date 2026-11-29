import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from "prom-client";
import type { Pool } from "pg";

@Injectable()
export class MetricsService implements OnModuleInit, OnModuleDestroy {
  readonly registry = new Registry();
  readonly enabled: boolean;
  private readonly lag = monitorEventLoopDelay({ resolution: 20 });
  private timer?: ReturnType<typeof setInterval>;
  private pool?: Pool;
  private readonly sessionErrors = new Counter({ name: "seminar_session_store_errors_total", help: "Lỗi kho phiên", registers: [this.registry] });
  private readonly sessionLatency = new Histogram({ name: "seminar_session_store_duration_seconds", help: "Thời gian kiểm tra kho phiên", registers: [this.registry] });
  observeSessionFailure(): void { if (this.enabled) this.sessionErrors.inc(); }
  observeSessionLatency(ms: number): void { if (this.enabled) this.sessionLatency.observe(ms / 1000); }
  private readonly cache = new Counter({ name: "seminar_cache_requests_total", help: "Kết quả đọc cache, không ghi key hoặc dữ liệu", labelNames: ["result"], registers: [this.registry] });
  observeCache(result: "l1" | "l2" | "miss" | "bypass"): void { if (this.enabled) this.cache.inc({ result }); }
  private readonly http = new Histogram({ name: "seminar_http_duration_seconds", help: "HTTP latency by route template", labelNames: ["method", "route", "status"], buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10], registers: [this.registry] });
  private readonly query = new Histogram({ name: "seminar_db_query_duration_seconds", help: "Database query latency without SQL or parameters", buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5], registers: [this.registry] });
  private readonly eventLoop = new Gauge({ name: "seminar_event_loop_lag_p99_seconds", help: "Event loop delay p99 over the last 10 seconds", registers: [this.registry] });
  private readonly connections = new Gauge({ name: "seminar_db_connections", help: "Postgres pool connections", labelNames: ["state"], registers: [this.registry] });
  private readonly jobs = new Gauge({ name: "seminar_queue_jobs", help: "Số job theo queue và trạng thái", labelNames: ["queue", "state"], registers: [this.registry] });
  private readonly jobDuration = new Histogram({ name: "seminar_job_duration_seconds", help: "Thời gian xử lý job không kèm payload", labelNames: ["queue"], buckets: [0.01, 0.1, 0.5, 1, 5, 15, 60, 120], registers: [this.registry] });
  setJobCount(queue: string, state: string, count: number): void { if (this.enabled) this.jobs.set({ queue, state }, count); }
  observeJob(queue: string, ms: number): void { if (this.enabled) this.jobDuration.observe({ queue }, ms / 1000); }
  private readonly workerDuration = new Gauge({ name: "seminar_worker_job_duration_seconds", help: "Thời lượng tổng cộng và số job từ các worker qua Redis", labelNames: ["queue", "stat"], registers: [this.registry] });
  setWorkerDuration(queue: string, stat: string, value: number): void { if (this.enabled) this.workerDuration.set({ queue, stat }, value); }
  constructor(@Inject(ConfigService) config: ConfigService) { this.enabled = config.get<boolean>("METRICS_ENABLED") === true; }
  registerPool(pool: Pool): void { this.pool = pool; }
  observeQuery(ms: number): void { if (this.enabled) this.query.observe(ms / 1000); }
  observeHttp(method: string, route: string, status: number, seconds: number): void {
    if (this.enabled) this.http.observe({ method, route, status: String(status) }, seconds);
  }
  onModuleInit(): void {
    if (!this.enabled) return;
    collectDefaultMetrics({ register: this.registry });
    this.lag.enable();
    this.timer = setInterval(() => {
      this.eventLoop.set(this.lag.percentile(99) / 1e9);
      this.lag.reset();
      if (this.pool) {
        this.connections.set({ state: "total" }, this.pool.totalCount);
        this.connections.set({ state: "idle" }, this.pool.idleCount);
        this.connections.set({ state: "waiting" }, this.pool.waitingCount);
      }
    }, 10_000);
    this.timer.unref();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); this.lag.disable(); this.registry.clear(); }
}
