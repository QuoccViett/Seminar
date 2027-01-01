import { ConflictException, ForbiddenException, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import bcrypt from "bcrypt";
import { PrismaService } from "../../prisma/prisma.service.js";
import { AuditService } from "../../common/services/audit.service.js";
import { RuntimeCache } from "../../common/services/runtime-cache.service.js";
import { SessionService } from "../../common/session/session.service.js";
import { openSealedData, sealData } from "../../common/security/sealed-data.js";
import { newTotpSecret, verifyTotp } from "../../common/security/totp.js";
import type { Prisma, UserMfa } from "../../generated/prisma/client.js";

type Identity = { id: string; role: string; credentialVersion?: number; sid?: string };
const invalidCode = () => new UnauthorizedException({ code: "MFA_INVALID", message: "Mã xác thực không hợp lệ, đã dùng hoặc hết hạn. Hãy dùng mã mới hoặc mã khôi phục." });
const recoveryHash = (userId: string, code: string) => createHash("sha256").update(`${userId}:${code}`).digest("hex");

@Injectable()
export class MfaService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(RuntimeCache) private readonly cache: RuntimeCache,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  private isEnabled(): boolean { return this.config.get<boolean>("MFA_ENABLED") !== false; }
  private assertEnabled(): void {
    if (!this.isEnabled()) throw new ForbiddenException({ code: "MFA_DISABLED", message: "Xác thực hai bước đang tạm tắt." });
  }
  private required(role: string): boolean { return this.isEnabled() && String(this.config.get("MFA_REQUIRED_ROLES") ?? "").split(",").includes(role); }
  private encrypt(secret: string, userId: string): string { return sealData(Buffer.from(secret), this.config.getOrThrow<string>("MFA_ENCRYPTION_KEY"), `mfa:${userId}`).toString("base64"); }
  private decrypt(secret: string, userId: string): string { return openSealedData(Buffer.from(secret, "base64"), this.config.getOrThrow<string>("MFA_ENCRYPTION_KEY"), `mfa:${userId}`).toString(); }

  async status(user: Identity) {
    if (!this.isEnabled()) return { mfaAvailable: false, mfaEnabled: false, mfaRequired: false, mfaEnrollmentRequired: false };
    const row = await this.prisma.userMfa.findUnique({ where: { userId: user.id }, select: { enabledAt: true } });
    return { mfaAvailable: true, mfaEnabled: !!row?.enabledAt, mfaRequired: this.required(user.role), mfaEnrollmentRequired: this.required(user.role) && !row?.enabledAt };
  }

  async assertAuthorized(user: Identity, allowEnrollment: boolean, verified?: unknown): Promise<void> {
    const status = await this.status(user);
    if (status.mfaEnabled && verified !== true) throw new UnauthorizedException({ code: "MFA_REQUIRED", message: "Phiên này chưa xác minh hai bước. Vui lòng đăng nhập lại." });
    if (!allowEnrollment && status.mfaEnrollmentRequired) {
      throw new ForbiddenException({ code: "MFA_ENROLLMENT_REQUIRED", message: "Bạn cần bật xác thực hai bước trước khi sử dụng hệ thống." });
    }
  }

  private async lockUser(tx: Prisma.TransactionClient, id: string) { await tx.$executeRaw`SELECT 1 FROM "users" WHERE "id" = ${id}::uuid FOR UPDATE`; }

  /** Khóa người dùng để một OTP hoặc mã khôi phục chỉ thành công đúng một lần. */
  private async consume(tx: Prisma.TransactionClient, row: UserMfa, code: string): Promise<boolean> {
    if (!row.secretCiphertext || !row.enabledAt) return false;
    if (/^\d{6}$/.test(code)) {
      const step = verifyTotp(this.decrypt(row.secretCiphertext, row.userId), code, row.lastUsedStep);
      if (step === null) return false;
      await tx.userMfa.update({ where: { userId: row.userId }, data: { lastUsedStep: step } });
      return true;
    }
    if (!/^[A-Za-z0-9_-]{22}$/.test(code)) return false;
    const hash = recoveryHash(row.userId, code);
    const match = row.recoveryHashes.find(value => timingSafeEqual(Buffer.from(value), Buffer.from(hash)));
    if (!match) return false;
    await tx.userMfa.update({ where: { userId: row.userId }, data: { recoveryHashes: { set: row.recoveryHashes.filter(value => value !== match) } } });
    await this.audit.record({ actorId: row.userId, action: "MFA_RECOVERY_USED", entity: "User", entityId: row.userId }, tx);
    return true;
  }

  async verifyLogin(user: Identity, code: unknown, claimSession?: () => Promise<void>, ip?: string): Promise<void> {
    const outcome = await this.prisma.$transaction(async tx => {
      await this.lockUser(tx, user.id);
      const current = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { credentialVersion: true } });
      if (current.credentialVersion !== user.credentialVersion) return "changed";
      if (!this.isEnabled()) { await claimSession?.(); return "ok"; }
      const row = await tx.userMfa.findUnique({ where: { userId: user.id } });
      if (!row?.enabledAt) { await claimSession?.(); return "ok"; }
      if (typeof code !== "string" || !code) return "required";
      if (await this.consume(tx, row, code)) { await claimSession?.(); return "ok"; }
      await this.audit.record({ actorId: user.id, action: "MFA_FAILED", entity: "User", entityId: user.id, ip }, tx);
      return "invalid";
    });
    if (outcome === "required") throw new UnauthorizedException({ code: "MFA_REQUIRED", message: "Nhập mã từ ứng dụng xác thực hoặc mã khôi phục để đăng nhập." });
    if (outcome !== "ok") throw invalidCode();
  }

  private async checkPassword(id: string, password: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id }, select: { passwordHash: true, credentialVersion: true, username: true } });
    if (!await bcrypt.compare(password, user.passwordHash)) throw new UnauthorizedException({ code: "INVALID_CREDENTIALS", message: "Mật khẩu hiện tại không chính xác." });
    return user;
  }

  async setup(id: string, password: string, proof?: string) {
    this.assertEnabled();
    const user = await this.checkPassword(id, password);
    const secret = newTotpSecret(); const encrypted = this.encrypt(secret, id);
    await this.prisma.$transaction(async tx => {
      await this.lockUser(tx, id);
      const current = await tx.user.findUniqueOrThrow({ where: { id }, select: { credentialVersion: true } });
      if (current.credentialVersion !== user.credentialVersion) throw invalidCode();
      const row = await tx.userMfa.findUnique({ where: { userId: id } });
      if (row?.enabledAt && !proof) throw new ConflictException({ code: "MFA_ALREADY_ENABLED", message: "Xác thực hai bước đã được bật." });
      if (proof && (!row?.enabledAt || !await this.consume(tx, row, proof))) throw invalidCode();
      const data = { pendingSecret: encrypted, pendingExpiresAt: new Date(Date.now() + 600000) };
      await tx.userMfa.upsert({ where: { userId: id }, create: { userId: id, ...data }, update: data });
    });
    const label = encodeURIComponent(`Seminar:${user.username}`);
    return { secret, otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=Seminar&algorithm=SHA1&digits=6&period=30`, expiresIn: 600 };
  }

  async enable(id: string, code: string, sid?: string) {
    this.assertEnabled();
    const codes = Array.from({ length: 10 }, () => randomBytes(16).toString("base64url"));
    await this.prisma.$transaction(async tx => {
      await this.lockUser(tx, id);
      const row = await tx.userMfa.findUnique({ where: { userId: id } });
      if (!row?.pendingSecret || !row.pendingExpiresAt || row.pendingExpiresAt.getTime() <= Date.now()) throw invalidCode();
      const step = verifyTotp(this.decrypt(row.pendingSecret, id), code, -1);
      if (step === null) throw invalidCode();
      await tx.userMfa.update({ where: { userId: id }, data: { secretCiphertext: row.pendingSecret, pendingSecret: null, pendingExpiresAt: null, enabledAt: new Date(), lastUsedStep: step, recoveryHashes: codes.map(value => recoveryHash(id, value)) } });
      await this.revoke(tx, id, "MFA_ENABLED");
    });
    await this.cache.invalidateUser(id); if (sid) await this.sessions.release(id, sid);
    return { recoveryCodes: codes, message: "Đã bật xác thực hai bước. Lưu mã khôi phục ở nơi riêng tư rồi đăng nhập lại." };
  }

  async disable(user: Identity, password: string, code: string) {
    this.assertEnabled();
    // ADMIN bắt buộc MFA chỉ có thể thay thiết bị qua quy trình quản trị ngoài phiên này.
    if (this.required(user.role)) throw new ForbiddenException({ code: "MFA_REQUIRED_BY_POLICY", message: "Chính sách yêu cầu tài khoản này luôn bật xác thực hai bước." });
    const before = await this.checkPassword(user.id, password);
    await this.prisma.$transaction(async tx => {
      await this.lockUser(tx, user.id);
      const current = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { credentialVersion: true } });
      if (current.credentialVersion !== before.credentialVersion) throw invalidCode();
      const row = await tx.userMfa.findUnique({ where: { userId: user.id } });
      if (!row || !await this.consume(tx, row, code)) throw invalidCode();
      await tx.userMfa.delete({ where: { userId: user.id } });
      await this.revoke(tx, user.id, "MFA_DISABLED");
    });
    await this.cache.invalidateUser(user.id); if (user.sid) await this.sessions.release(user.id, user.sid);
    return { message: "Đã tắt xác thực hai bước. Vui lòng đăng nhập lại." };
  }

  private async revoke(tx: Prisma.TransactionClient, id: string, action: string) {
    await tx.user.update({ where: { id }, data: { credentialVersion: { increment: 1 }, updatedAt: new Date() } });
    await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.record({ actorId: id, action, entity: "User", entityId: id }, tx);
  }
}
