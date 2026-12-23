import { Inject, Injectable, Logger, UnauthorizedException, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Redis } from "ioredis";
import { REDIS } from "../redis/redis.module.js";
import { MetricsService } from "../services/metrics.service.js";

export interface SessionStore {
  remaining(userId: string, sid: string, renewMs?: number): Promise<number>;
  claim(userId: string, sid: string, ttlMs: number, force: boolean): Promise<boolean>;
  touch(userId: string, sid: string, ttlMs: number): Promise<boolean>;
  release(userId: string, sid: string): Promise<boolean>;
}

/** Kho phiên trong tiến trình, tự loại khóa hết hạn khi truy cập. */
export class MemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, { sid: string; expires: number; timer: ReturnType<typeof setTimeout> }>();
  private set(userId: string, sid: string, ttlMs: number): void {
    const previous = this.sessions.get(userId);
    if (previous) clearTimeout(previous.timer);
    const expires = Date.now() + ttlMs;
    const timer = setTimeout(() => { if (this.sessions.get(userId)?.expires === expires) this.sessions.delete(userId); }, ttlMs);
    timer.unref();
    this.sessions.set(userId, { sid, expires, timer });
  }
  private get(userId: string) {
    const value = this.sessions.get(userId);
    if (value && value.expires <= Date.now()) { clearTimeout(value.timer); this.sessions.delete(userId); return undefined; }
    return value;
  }
  async remaining(userId: string, sid: string, renewMs = 0) {
    const cur = this.get(userId);
    if (!cur) return 0;
    if (cur.sid !== sid) return -1;
    if (renewMs && cur.expires - Date.now() > renewMs - 250) return cur.expires - Date.now();
    if (renewMs) this.set(userId, sid, renewMs);
    return renewMs || Math.max(0, cur.expires - Date.now());
  }
  async claim(userId: string, sid: string, ttlMs: number, force: boolean): Promise<boolean> {
    const current = this.get(userId);
    if (current && current.sid !== sid && !force) return false;
    this.set(userId, sid, ttlMs);
    return true;
  }
  async touch(userId: string, sid: string, ttlMs: number): Promise<boolean> {
    if (this.get(userId)?.sid !== sid) return false;
    this.set(userId, sid, ttlMs);
    return true;
  }
  async release(userId: string, sid: string): Promise<boolean> {
    if (this.get(userId)?.sid !== sid) return false;
    clearTimeout(this.sessions.get(userId)!.timer);
    return this.sessions.delete(userId);
  }
}

const CLAIM = `local cur=redis.call('GET',KEYS[1])
if cur and cur~=ARGV[1] and ARGV[3]~='1' then return 0 end
redis.call('SET',KEYS[1],ARGV[1],'PX',ARGV[2]) return 1`;
const TOUCH = `if redis.call('GET',KEYS[1])==ARGV[1] then redis.call('PEXPIRE',KEYS[1],ARGV[2]) return 1 end return 0`;
const RELEASE = `if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0`;

/** Các thao tác nguyên tử không nhận lại khóa đã bị thay thế. */
export class RedisSessionStore implements SessionStore {
  constructor(private readonly redis: Redis, private readonly prefix = "sess:") {}
  async remaining(userId: string, sid: string, renewMs = 0) {
    // Check ownership and expiry, and only then extend an existing key in the same Lua command.
    return Number(await this.redis.eval(`local current=redis.call('GET',KEYS[1])
      if not current then return 0 end
      if current~=ARGV[1] then return -1 end
      local ttl=redis.call('PTTL',KEYS[1])
      if ttl<=0 then return 0 end
      if tonumber(ARGV[2])>0 and ttl>tonumber(ARGV[2])-250 then return ttl end
      if tonumber(ARGV[2])>0 then redis.call('PEXPIRE',KEYS[1],ARGV[2]); return tonumber(ARGV[2]) end
      return ttl`, 1, this.prefix + userId, sid, renewMs));
  }
  async claim(userId: string, sid: string, ttlMs: number, force: boolean): Promise<boolean> {
    return Number(await this.redis.eval(CLAIM, 1, this.prefix + userId, sid, ttlMs, force ? 1 : 0)) === 1;
  }
  async touch(userId: string, sid: string, ttlMs: number): Promise<boolean> {
    return Number(await this.redis.eval(TOUCH, 1, this.prefix + userId, sid, ttlMs)) === 1;
  }
  async release(userId: string, sid: string): Promise<boolean> {
    return Number(await this.redis.eval(RELEASE, 1, this.prefix + userId, sid)) === 1;
  }
}

@Injectable()
export class SessionService {
  private readonly store: SessionStore;
  private readonly logger = new Logger(SessionService.name);
  private readonly enabled: boolean;
  private readonly failOpen: boolean;
  private readonly ttlMs: number;
  constructor(@Inject(REDIS) redis: Redis | null, @Inject(ConfigService) config: ConfigService, @Inject(MetricsService) private readonly metrics: MetricsService) {
    this.store = redis ? new RedisSessionStore(redis) : new MemorySessionStore();
    this.enabled = config.get<boolean>("SINGLE_SESSION_ENABLED") !== false;
    this.failOpen = config.get<boolean>("SESSION_FAIL_OPEN") === true;
    this.ttlMs = Number(config.get("SESSION_IDLE_TIMEOUT_SECONDS") ?? 180) * 1000;
  }
  private async execute<T>(action: () => Promise<T>, fallback: T): Promise<T> {
    const started = Date.now();
    try { return await action(); } catch {
      this.metrics.observeSessionFailure();
      this.logger.warn("Không thể kiểm tra phiên; kiểm tra kết nối Redis.");
      if (this.failOpen) return fallback;
      throw new ServiceUnavailableException({ statusCode: 503, code: "SESSION_STORE_UNAVAILABLE", message: "Không thể kiểm tra phiên đăng nhập.", details: [] });
    } finally { this.metrics.observeSessionLatency(Date.now() - started); }
  }
  private key(userId: string, sid: string) { return this.enabled ? userId : userId + ":" + sid; }
  claim(userId: string, sid: string, force = false) {
    return this.execute(() => this.store.claim(this.key(userId, sid), sid, this.ttlMs, force), true);
  }
  async check(userId: string, sid: string, activity = false) {
    const remaining = await this.execute(() => this.store.remaining(this.key(userId, sid), sid, activity ? this.ttlMs : 0), this.ttlMs);
    if (remaining <= 0) throw new UnauthorizedException({ statusCode: 401,
      code: remaining < 0 ? "SESSION_REPLACED" : "SESSION_IDLE_TIMEOUT",
      message: remaining < 0 ? "Tài khoản vừa đăng nhập ở nơi khác." : "Phiên hết hạn do không thao tác. Vui lòng đăng nhập lại.", details: [] });
    const serverTime = Date.now();
    return { idleExpiresAt: serverTime + Math.min(remaining, this.ttlMs), serverTime, sessionId: sid };
  }
  touch(userId: string, sid: string) {
    if (!this.enabled) return Promise.resolve(true);
    return this.execute(() => this.store.touch(userId, sid, this.ttlMs), true);
  }
  release(userId: string, sid: string) { return this.execute(() => this.store.release(this.key(userId, sid), sid), true); }
}
