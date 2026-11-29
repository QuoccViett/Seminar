import { Inject, Injectable, OnModuleDestroy, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Redis } from "ioredis";
import { REDIS } from "../redis/redis.module.js";
import { MetricsService } from "./metrics.service.js";
import { encodeCacheValue, decodeCacheValue } from "./runtime-cache.codec.js";

type Entry = { expires: number; value: Promise<unknown> };
type Loaded<T> = { value: T; expires: number };
const RELEASE = "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0";

/** Cache L1 có giới hạn, L2 dùng version dùng chung; không lưu lỗi hoặc hồ sơ riêng của đơn vị. */
@Injectable()
export class RuntimeCache implements OnModuleDestroy {
  private readonly entries = new Map<string, Entry>();
  private readonly versions = new Map<string, number>();
  private recovery?: Promise<void>;
  private readonly recovered = () => { this.recovery = this.invalidate(); };
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    @Optional() @Inject(REDIS) private readonly redis?: Redis | null,
    @Optional() @Inject(MetricsService) private readonly metrics?: MetricsService,
  ) { this.redis?.on?.("ready", this.recovered); }

  onModuleDestroy(): void { this.redis?.off?.("ready", this.recovered); }

  ttl(kind: "auth" | "dashboard"): number {
    return this.config.get<number>(kind === "auth" ? "AUTH_CACHE_TTL_MS" : "DASHBOARD_CACHE_TTL_MS") ?? (kind === "auth" ? 60_000 : 15_000);
  }

  private namespace(key: string): [string, string] {
    const [kind, id, ...rest] = key.split(":");
    return [kind === "dashboard" ? "dashboard" : ["auth", "period", "bell"].includes(kind) ? `${kind}:${id}` : "runtime",
      kind === "dashboard" ? key.slice(10) : rest.join(":") || key];
  }

  /** Kiểm version trước cả L1 để khóa tài khoản ở replica khác có hiệu lực ngay. */
  async remember<T>(key: string, ttl: number, read: () => Promise<T>): Promise<T> {
    if (ttl <= 0) return read();
    const [namespace, suffix] = this.namespace(key);
    let version: string;
    try {
      if (this.recovery) await this.recovery;
      version = this.redis
        ? (await this.redis.mget("ver:ns:{all}", `ver:ns:{${namespace}}`)).map(value => value ?? "0").join(".")
        : `${this.versions.get("all") ?? 0}.${this.versions.get(namespace) ?? 0}`;
    } catch { this.metrics?.observeCache("bypass"); return read(); }
    const physical = `ns:{${namespace}}:v${version}:${suffix}`;
    const existing = this.entries.get(physical);
    if (existing && existing.expires > Date.now()) { this.metrics?.observeCache("l1"); return existing.value as Promise<T>; }
    this.entries.delete(physical);
    if (this.entries.size >= 5000) this.entries.delete(this.entries.keys().next().value!);
    const entry: Entry = { expires: Infinity, value: Promise.resolve().then(async () => {
      const loaded = await this.load(physical, ttl, read);
      entry.expires = Math.min(loaded.expires, Date.now() + (this.redis ? 1500 : ttl));
      return loaded.value;
    }) };
    this.entries.set(physical, entry);
    try {
      const value = await entry.value as T;
      return value;
    } catch (error) { if (this.entries.get(physical) === entry) this.entries.delete(physical); throw error; }
  }

  private async load<T>(key: string, ttl: number, read: () => Promise<T>): Promise<Loaded<T>> {
    if (!this.redis) { this.metrics?.observeCache("miss"); return { value: await read(), expires: Date.now() + ttl }; }
    const lock = `lock:${key}`; const owner = randomUUID();
    let locked = false;
    try {
      // Chờ tối đa một lease; lease mới nhận lại công việc khi process giữ khóa chết.
      const until = Date.now() + 5500;
      while (true) {
        const cached = await this.redis.get(key);
        if (cached !== null) {
          const loaded = decodeCacheValue(cached) as Loaded<T>;
          if (loaded.expires > Date.now()) { this.metrics?.observeCache("l2"); return loaded; }
        }
        locked = await this.redis.set(lock, owner, "PX", 5000, "NX") === "OK";
        if (locked || Date.now() >= until) break;
        await sleep(20);
      }
    } catch { this.metrics?.observeCache("bypass"); return { value: await read(), expires: 0 }; }
    try {
      this.metrics?.observeCache("miss");
      const loaded = { value: await read(), expires: Date.now() + ttl };
      if (locked) {
        // Chỉ chủ lease được ghi, process chậm không ghi đè kết quả của chủ mới.
        try { await this.redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then redis.call('SET',KEYS[2],ARGV[2],'PX',ARGV[3]) return 1 end return 0", 2, lock, key, owner, encodeCacheValue(loaded), ttl); } catch { /* DB vẫn phục vụ khi Redis lỗi. */ }
      }
      return loaded;
    } finally {
      if (locked) { try { await this.redis.eval(RELEASE, 1, lock, owner); } catch { /* Lease tự hết hạn. */ } }
    }
  }

  /** Tăng version sau commit; key cũ tự hết TTL, không quét hoặc xóa dữ liệu theo mẫu. */
  async invalidateNamespace(namespace: string): Promise<void> {
    this.versions.set(namespace, (this.versions.get(namespace) ?? 0) + 1);
    // Version nằm trong key L1 nên key cũ không thể được dùng lại; không duyệt cả Map mỗi lần lưu điểm.
    if (namespace === "all") this.entries.clear();
    if (this.redis) { try { await this.redis.incr(`ver:ns:{${namespace}}`); } catch { this.metrics?.observeCache("bypass"); } }
  }

  invalidate(): Promise<void> { return this.invalidateNamespace("all"); }
  invalidateBusiness(): Promise<void> { return this.invalidateNamespace("dashboard"); }
  invalidateUser(id: string): Promise<void> { return this.invalidateNamespace(`auth:${id}`); }
  invalidatePeriod(id: string): Promise<void> { return this.invalidateNamespace(`period:${id}`); }
  invalidateBell(id: string): Promise<void> { return this.invalidateNamespace(`bell:${id}`); }
}
