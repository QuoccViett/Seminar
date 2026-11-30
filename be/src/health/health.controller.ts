import { Controller, Get, Inject, Optional, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Redis } from "ioredis";
import { REDIS } from "../common/redis/redis.module.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { WorkerRunner, type WorkerStatus } from "../worker/worker-runner.service.js";

@ApiTags("Health")
@Controller("api/v1/health")
export class HealthController {
  //constructor(private readonly prisma: PrismaService) {}
  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis | null,
    @Optional() @Inject(ConfigService) private readonly config?: ConfigService,
    @Optional() @Inject(WorkerRunner) private readonly worker?: WorkerRunner,
  ) {}

  @Get()
  @ApiOperation({ summary: "Kiểm tra trạng thái API và cơ sở dữ liệu" })
  @ApiResponse({ status: 200, description: "Hệ thống đang hoạt động", schema: { example: { status: "ok", timestamp: "2026-11-03T00:00:00.000Z", database: "up" } } })
  @ApiResponse({ status: 503, description: "Cơ sở dữ liệu không khả dụng" })
  /** Kiểm tra kết nối DB bằng truy vấn không thay đổi dữ liệu và trả thời gian UTC
   * Khi kết nối lỗi chỉ ghi thông báo chung, tránh lộ chuỗi kết nối hoặc chi tiết provider
   */
  async check(): Promise<{ status: "ok"; timestamp: string; database: "up"; redis: "up" | "down" | "disabled"; worker: WorkerStatus; revision: string }> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      let redis: "up" | "down" | "disabled" = "disabled";
      if (this.redis) { try { redis = await this.redis.ping() === "PONG" ? "up" : "down"; } catch { redis = "down"; } }
      if (this.config?.get("NODE_ENV") === "production" && redis !== "up") throw new ServiceUnavailableException({ code: "SESSION_STORE_UNAVAILABLE", message: "Kho phiên chưa sẵn sàng." });
      const revision = this.config?.get<string>("RENDER_GIT_COMMIT") || this.config?.get<string>("BUILD_REVISION") || "local";
      return { status: "ok", timestamp: new Date().toISOString(), database: "up", redis, worker: this.worker?.getStatus() ?? "disabled", revision: /^[a-f0-9]{7,40}$/i.test(revision) ? revision : "local" };
    } catch (error) {
  if (error instanceof ServiceUnavailableException) throw error;
  console.error("Không thể kiểm tra kết nối cơ sở dữ liệu");

  throw new ServiceUnavailableException({
    code: "DATABASE_UNAVAILABLE",
    message: "Không thể kết nối cơ sở dữ liệu",
  });
}
  }
}
