import { Global, Inject, Injectable, Module, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Redis } from "ioredis";

export const REDIS = Symbol("REDIS");

@Injectable()
class RedisLifecycle implements OnModuleDestroy {
  constructor(@Inject(REDIS) private readonly redis: Redis | null) {}
  async onModuleDestroy(): Promise<void> {
    if (this.redis) { try { await this.redis.quit(); } catch { this.redis.disconnect(); } }
  }
}

@Global()
@Module({ providers: [{ provide: REDIS, inject: [ConfigService], useFactory: (config: ConfigService) => {
  const url = config.get<string>("REDIS_URL");
  if (!url) return null;
  const redis = new Redis(url, { enableOfflineQueue: false, maxRetriesPerRequest: 2 });
  redis.on("error", () => { /* Tránh ghi thông tin kết nối vào log. */ });
  return redis;
} }, RedisLifecycle], exports: [REDIS] })
export class RedisModule {}
