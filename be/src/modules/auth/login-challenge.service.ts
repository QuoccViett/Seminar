import { ConflictException, Inject, Injectable, Optional, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import type { Redis } from "ioredis";
import { REDIS } from "../../common/redis/redis.module.js";
import { AuditService } from "../../common/services/audit.service.js";

type Challenge = { userId: string; credentialVersion: number; attempts: number; expiresAt: number; loginMethod?: "PASSWORD" | "VNEID" };
const TTL_SECONDS = 300;
const MAX_ATTEMPTS = 5;
const ATTEMPT = `local value=redis.call('GET',KEYS[1])
if not value or value=='cancelled' then return nil end
local entry=cjson.decode(value)
if entry.attempts>=tonumber(ARGV[1]) then redis.call('DEL',KEYS[1]) return cjson.encode({exhausted=true,userId=entry.userId}) end
entry.attempts=entry.attempts+1
redis.call('SET',KEYS[1],cjson.encode(entry),'KEEPTTL') return cjson.encode(entry)`;
const TAKE = "local value=redis.call('GET',KEYS[1]) if value and value~='cancelled' then redis.call('DEL',KEYS[1]) return value end return nil";

export const invalidLoginChallenge = () => new UnauthorizedException({ code: "MFA_CHALLENGE_EXPIRED", message: "Phiên xác thực đã hết hạn hoặc đã đạt giới hạn thử. Hãy hủy và đăng nhập lại." });

/** Quyền hẹp cho bước OTP: không chứa mật khẩu, không phải token phiên và chỉ hoàn tất một lần. */
@Injectable()
export class LoginChallengeService {
  private readonly entries = new Map<string, { value: Challenge | null; expires: number }>();
  constructor(
    @Optional() @Inject(REDIS) private readonly redis?: Redis | null,
    @Optional() @Inject(AuditService) private readonly audit?: AuditService,
  ) {}

  private key(token: unknown): string {
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw invalidLoginChallenge();
    return `mfa-login:${createHash("sha256").update(token).digest("hex")}`;
  }

  private async available<T>(action: () => Promise<T>): Promise<T> {
    try { return await action(); }
    catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new ServiceUnavailableException({ code: "MFA_CHALLENGE_UNAVAILABLE", message: "Không thể kiểm tra bước xác thực. Vui lòng thử lại." });
    }
  }

  private trim(): void {
    for (const [key, entry] of this.entries) if (entry.expires <= Date.now()) this.entries.delete(key);
    if (this.entries.size >= 5000) this.entries.delete(this.entries.keys().next().value!);
  }

  async issue(user: { id: string; credentialVersion: number }, loginMethod: "PASSWORD" | "VNEID" = "PASSWORD") {
    const challengeToken = randomBytes(32).toString("base64url");
    const key = this.key(challengeToken);
    const value: Challenge = { userId: user.id, credentialVersion: user.credentialVersion, attempts: 0, expiresAt: Date.now() + TTL_SECONDS * 1000, loginMethod };
    await this.available(async () => {
      if (this.redis) { await this.redis.set(key, JSON.stringify(value), "EX", TTL_SECONDS); return; }
      this.trim();
      this.entries.set(key, { value, expires: value.expiresAt });
    });
    return { mfaRequired: true as const, challengeToken, expiresIn: TTL_SECONDS };
  }

  async attempt(token: unknown, ip?: string): Promise<Challenge> {
    const key = this.key(token);
    return this.available(async () => {
      if (this.redis) {
        const value = await this.redis.eval(ATTEMPT, 1, key, MAX_ATTEMPTS);
        if (typeof value !== "string") throw invalidLoginChallenge();
        const parsed = JSON.parse(value) as Challenge & { exhausted?: boolean };
        if (parsed.exhausted) {
          await this.audit?.record({ actorId: parsed.userId, action: "MFA_CHALLENGE_EXHAUSTED", entity: "User", entityId: parsed.userId, ip });
          throw invalidLoginChallenge();
        }
        return parsed;
      }
      const entry = this.entries.get(key);
      if (!entry || entry.expires <= Date.now()) { this.entries.delete(key); throw invalidLoginChallenge(); }
      if (!entry.value) throw invalidLoginChallenge();
      if (entry.value.attempts >= MAX_ATTEMPTS) {
        const userId = entry.value.userId;
        this.entries.delete(key);
        await this.audit?.record({ actorId: userId, action: "MFA_CHALLENGE_EXHAUSTED", entity: "User", entityId: userId, ip });
        throw invalidLoginChallenge();
      }
      entry.value.attempts++;
      return { ...entry.value };
    });
  }

  /** Lấy và xóa nguyên tử trước mọi thay đổi SID, kể cả yêu cầu force đồng thời. */
  private async take(token: unknown): Promise<Challenge> {
    const key = this.key(token);
    return this.available(async () => {
      if (this.redis) {
        const value = await this.redis.eval(TAKE, 1, key);
        if (typeof value !== "string") throw invalidLoginChallenge();
        return JSON.parse(value) as Challenge;
      }
      const entry = this.entries.get(key);
      if (!entry?.value || entry.expires <= Date.now()) throw invalidLoginChallenge();
      this.entries.delete(key);
      return entry.value;
    });
  }

  async consume(token: unknown): Promise<void> { await this.take(token); }

  async finish(token: unknown, claimSession: () => Promise<void>): Promise<void> {
    const entry = await this.take(token);
    try { await claimSession(); }
    catch (error) {
      // Chưa thay phiên: giữ challenge để chính người dùng xác nhận force, không kéo dài hạn gốc.
      if (error instanceof ConflictException && (error.getResponse() as { code?: string }).code === "SESSION_ACTIVE_ELSEWHERE" && entry.expiresAt > Date.now()) {
        const key = this.key(token);
        await this.available(async () => {
          if (this.redis) await this.redis.set(key, JSON.stringify(entry), "PX", entry.expiresAt - Date.now(), "NX");
          else if (!this.entries.has(key)) this.entries.set(key, { value: entry, expires: entry.expiresAt });
        });
      }
      throw error;
    }
  }

  async cancel(token: unknown): Promise<{ success: true }> {
    const key = this.key(token);
    // Dấu hủy ngắn hạn chặn một yêu cầu xung đột đang chờ khôi phục challenge.
    await this.available(async () => {
      if (this.redis) await this.redis.set(key, "cancelled", "EX", TTL_SECONDS);
      else { this.trim(); this.entries.set(key, { value: null, expires: Date.now() + TTL_SECONDS * 1000 }); }
    });
    return { success: true };
  }
}
