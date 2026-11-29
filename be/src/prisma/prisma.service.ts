import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";
import { Pool } from "pg";
import { MetricsService } from "../common/services/metrics.service.js";
import { collectCommitEffects, clearCommitEffects } from "./commit-effects.js";
import { JobsService } from "../common/jobs/jobs.service.js";

@Injectable()
export class PrismaService extends PrismaClient<{ adapter: PrismaPg; errorFormat: "minimal"; log: [{ emit: "event"; level: "query" }] }> implements OnModuleInit, OnModuleDestroy {
  /** Tạo kết nối PostgreSQL từ cấu hình và yêu cầu mỗi phiên dùng múi giờ UTC
   * Dữ liệu lịch được xử lý nhất quán giữa các môi trường có múi giờ máy khác nhau
   */
  constructor(@Inject(ConfigService) configService: ConfigService, @Optional() @Inject(MetricsService) metrics?: MetricsService,
    @Optional() @Inject(JobsService) private readonly jobs?: JobsService) {
    const pool = new Pool({ connectionString: configService.getOrThrow<string>("DATABASE_URL"), options: "-c timezone=UTC",
      max: configService.get<number>("DB_POOL_MAX") ?? 20, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000 });
    super({
      // Tránh tạo callsite chẩn đoán trên từng truy vấn; lỗi API vẫn do filter chuẩn hóa.
      errorFormat: "minimal",
      // Pool thuộc service: cả $disconnect() trực tiếp và Nest shutdown đều phải đóng pool.
      adapter: new PrismaPg(pool, { disposeExternalPool: true }),
      log: [{ emit: "event", level: "query" }],
    });
    metrics?.registerPool(pool);
    this.$on("query", (event) => metrics?.observeQuery(event.duration));
    const transaction = this.$transaction.bind(this) as (input: unknown, options?: unknown) => Promise<unknown>;
    // Prisma chỉ resolve sau COMMIT. Hiệu ứng cache tuyệt đối không chạy trong callback hoặc khi rollback.
    Object.defineProperty(this, "$transaction", { value: async (input: unknown, options?: unknown) => {
      if (typeof input !== "function") return transaction(input, options);
      let effects: ReturnType<typeof collectCommitEffects> | undefined;
      const result = await transaction(async (tx: object) => {
        effects = collectCommitEffects(tx);
        try { return await input(tx); } finally { clearCommitEffects(tx); }
      }, options);
      if (effects) await Promise.all([...effects.values()].map(effect => effect()));
      return result;
    } });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.jobs?.drain();
    await this.$disconnect();
  }
}
