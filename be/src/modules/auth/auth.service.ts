import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Optional, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { PrismaService } from "../../prisma/prisma.service.js";
import { AuditService } from "../../common/services/audit.service.js";
import { SessionService } from "../../common/session/session.service.js";
import { CredentialDispatchService } from "../notifications/credential-dispatch.service.js";
import { RuntimeCache } from "../../common/services/runtime-cache.service.js";
import { MfaService } from "./mfa.service.js";
import { invalidLoginChallenge, LoginChallengeService } from "./login-challenge.service.js";
import { VneidProvider } from "./vneid.provider.js";
import {
  INPUT_LIMITS,
  isNotBlankText,
  USERNAME_REGEX,
  validateStrongPassword,
} from "../../common/validators/input-rules.js";

const BCRYPT_ROUNDS = 12;
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(randomBytes(32).toString("hex"), BCRYPT_ROUNDS);
type SafeUser = {
  id: string; username: string; fullName: string; role: string; unitId: string | null; mustChangePassword: boolean; credentialVersion: number;
  vneidSubject?: string | null; vneidCitizenId?: string | null; vneidFullName?: string | null; vneidLevel?: number | null; vneidLinkedAt?: Date | null;
};
type AuthenticatedUser = { id: string; role: "ADMIN" | "UNIT"; unitId: string | null; sid?: string };

/** Tạo lỗi trường thống nhất, không tiết lộ dữ liệu người dùng đã gửi
 * Đầu vào là tên trường kỹ thuật và lời giải thích tiếng Việt, đầu ra là lỗi HTTP 400
 */
function validationError(field: string, message: string): BadRequestException {
  return new BadRequestException({ statusCode: 400, code: "VALIDATION_ERROR", message: "Dữ liệu gửi lên không hợp lệ.", details: [{ field, messages: [message] }] });
}
/** Dùng cùng phản hồi cho tài khoản không tồn tại, bị khóa hoặc sai mật khẩu để hạn chế dò tài khoản */
function invalidCredentials(): UnauthorizedException {
  return new UnauthorizedException({ statusCode: 401, code: "INVALID_CREDENTIALS", message: "Tên đăng nhập hoặc mật khẩu không chính xác." });
}
/** Không phân biệt token không tồn tại, hết hạn và bị thu hồi trong phản hồi gửi khách hàng */
function invalidRefreshToken(): UnauthorizedException {
  return new UnauthorizedException({ statusCode: 401, code: "INVALID_REFRESH_TOKEN", message: "Phiên làm mới không hợp lệ hoặc đã hết hạn.", details: [] });
}
/** Băm token trước khi tìm hoặc lưu để cơ sở dữ liệu không chứa token có thể sử dụng trực tiếp */
function hashRefreshToken(token: string): string { return createHash("sha256").update(token).digest("hex"); }
/** Chỉ đưa các trường hồ sơ an toàn ra ngoài, không trả phiên bản xác thực hoặc mật khẩu */
function toSafeUser(user: SafeUser) {
  return {
    id: user.id, username: user.username, fullName: user.fullName, role: user.role, unitId: user.unitId, mustChangePassword: user.mustChangePassword,
    ...(user.vneidSubject !== undefined ? { vneidSubject: user.vneidSubject, vneidCitizenId: user.vneidCitizenId ?? null, vneidFullName: user.vneidFullName ?? null, vneidLevel: user.vneidLevel ?? null, vneidLinkedAt: user.vneidLinkedAt ?? null } : {}),
  };
}
/** Kiểm tra token opaque do khách hàng gửi trước khi truy vấn, từ chối chuỗi rỗng */
function requireRefreshToken(body: { refreshToken?: unknown } | null | undefined): string {
  if (typeof body?.refreshToken !== "string" || !body.refreshToken.trim()) throw validationError("refreshToken", "Mã làm mới là bắt buộc.");
  return body.refreshToken;
}

@Injectable()
export class AuthService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(JwtService) private readonly jwtService: JwtService, @Optional() @Inject(ConfigService) private readonly config?: ConfigService, @Optional() @Inject(AuditService) private readonly audit?: AuditService, @Optional() @Inject(CredentialDispatchService) private readonly credentials?: CredentialDispatchService, @Inject(SessionService) private readonly sessions?: SessionService, @Optional() @Inject(RuntimeCache) private readonly cache?: RuntimeCache, @Optional() @Inject(MfaService) private readonly mfa?: MfaService, @Optional() @Inject(LoginChallengeService) private readonly challenges?: LoginChallengeService, @Optional() @Inject(VneidProvider) private readonly vneid?: VneidProvider) {}

  private async safeUser(user: SafeUser) {
    return {
      ...toSafeUser(user),
      ...(this.mfa ? await this.mfa.status(user) : {}),
      ...(this.vneid ? this.vneid.status(user) : {}),
    };
  }

  /** Chỉ tài khoản đang hoạt động, có vai trò và đơn vị nhất quán mới được cấp phiên */
  private isUsable(user: { role: string; unitId: string | null; isActive: boolean; unit?: { isActive: boolean } | null }): boolean {
    return user.isActive && (user.role === "ADMIN" ? user.unitId === null : user.role === "UNIT" && !!user.unitId && !!user.unit?.isActive);
  }
  /** Đọc hồ sơ và trạng thái đơn vị hiện hành để không tin quyền đã lưu trong token */
  private async findValidUser(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, username: true, fullName: true, role: true, unitId: true, isActive: true, mustChangePassword: true, credentialVersion: true, vneidSubject: true, vneidCitizenId: true, vneidFullName: true, vneidLevel: true, vneidLinkedAt: true, unit: { select: { id: true, code: true, name: true, unitType: true, isActive: true } } } });
    return user && this.isUsable(user) ? user : null;
  }
  /** Ký access token với phiên bản hiện tại, TTL và thuật toán đã được cấu hình tại module */
  private async signAccessToken(user: SafeUser, sid: string): Promise<string> {
    const proof = this.mfa ? { mfaVerified: (await this.mfa.status(user)).mfaEnabled } : {};
    return this.jwtService.signAsync({ sub: user.id, tokenUse: "access", ver: user.credentialVersion, sid, ...proof }, { expiresIn: this.accessTtl });
  }
  /** Trả thời hạn access theo cấu hình, mặc định 900 giây khi kiểm thử service độc lập */
  private get accessTtl(): number { return Number(this.config?.get("JWT_ACCESS_TTL_SECONDS") ?? 900); }
  /** Trả thời hạn refresh theo cấu hình, mặc định bảy ngày khi kiểm thử service độc lập */
  private get refreshTtl(): number { return Number(this.config?.get("JWT_REFRESH_TTL_SECONDS") ?? 604800); }

  /** Giữ dấu chính sách qua login, refresh và đổi mật khẩu; hash DB bao gồm cả dấu này. */
  private createRefreshToken(): string {
    return `${this.config?.get<boolean>("MFA_ENABLED") === false ? "mfa-off." : ""}${randomBytes(48).toString("base64url")}`;
  }

  /** Cấp phiên đăng nhập mới và cập nhật lần đăng nhập trong cùng giao dịch
   * Token ngẫu nhiên 48 byte chỉ trả một lần, cơ sở dữ liệu chỉ lưu bản băm SHA-256
   */
  private async createTokenPair(user: SafeUser & { passwordHash: string }, sid: string, force: boolean, ip?: string) {
    const now = new Date();
    const refreshToken = this.createRefreshToken();
    const accessToken = await this.signAccessToken(user, sid);
    await this.prisma.$transaction(async (tx) => {
      // Khóa và kiểm tra phiên bản cùng hash để không cấp phiên theo mật khẩu vừa bị đặt lại
      const current = await tx.user.updateMany({ where: { id: user.id, credentialVersion: user.credentialVersion, passwordHash: user.passwordHash, isActive: true }, data: { lastLoginAt: now, updatedAt: now } });
      if (current.count !== 1) throw invalidCredentials();
      // Sau khi khóa hàng người dùng, kiểm lại quyền sở hữu để các lần force đồng thời không thu hồi phiên thắng.
      if (this.sessions && !await this.sessions.touch(user.id, sid)) throw new UnauthorizedException({ statusCode: 401, code: "SESSION_REPLACED", message: "Tài khoản vừa đăng nhập ở nơi khác.", details: [] });
      if (force) await tx.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: now } });
      await tx.refreshToken.create({ data: { id: randomUUID(), userId: user.id, sessionId: sid, tokenHash: hashRefreshToken(refreshToken), expiresAt: new Date(now.getTime() + this.refreshTtl * 1000), createdAt: now } });
      await this.audit?.record({ actorId: user.id, action: "LOGIN_SUCCESS", entity: "User", entityId: user.id, ip }, tx);
    });
    return { ...await this.sessions?.check(user.id, sid), accessToken, refreshToken, tokenType: "Bearer", expiresIn: this.accessTtl, user: await this.safeUser(user) };
  }
  /** Xác minh thông tin đăng nhập và cấp phiên, kể cả tài khoản lạ vẫn so bcrypt giả
   * Không phân biệt tài khoản khóa, đơn vị khóa hoặc sai mật khẩu trong phản hồi lỗi
   */
  private async validateLogin(body: { username?: unknown; password?: unknown; force?: unknown } | null | undefined, ip?: string) {
    if (typeof body?.username !== "string" || !USERNAME_REGEX.test(body.username)) {
      throw validationError("username", "Tên đăng nhập phải có từ 3 đến 64 ký tự chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang và không có dấu cách.");
    }
    if (typeof body.password !== "string" || !isNotBlankText(body.password) || body.password.length < INPUT_LIMITS.LOGIN_PASSWORD_MIN || body.password.length > INPUT_LIMITS.LOGIN_PASSWORD_MAX) {
      throw validationError("password", "Mật khẩu phải có từ 6 đến 128 ký tự và không được toàn dấu cách.");
    }
    if (body.force !== undefined && typeof body.force !== "boolean") throw validationError("force", "Giá trị force phải là boolean.");
    const user = await this.prisma.user.findUnique({ where: { username: body.username.toLowerCase() }, select: { id: true, username: true, passwordHash: true, fullName: true, role: true, unitId: true, isActive: true, mustChangePassword: true, credentialVersion: true, vneidSubject: true, vneidCitizenId: true, vneidFullName: true, vneidLevel: true, vneidLinkedAt: true, unit: { select: { isActive: true } } } });
    const matches = await bcrypt.compare(body.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!user || !matches || !this.isUsable(user)) {
      await this.audit?.record({ actorId: user?.id ?? null, action: "LOGIN_FAILED", entity: "User", entityId: user?.id ?? "unknown", ip });
      throw invalidCredentials();
    }
    return user;
  }

  async login(body: { username?: unknown; password?: unknown; force?: unknown; otp?: unknown } | null | undefined, ip?: string) {
    const user = await this.validateLogin(body, ip);
    return this.completeLogin(user, body?.otp, body?.force === true, ip);
  }

  /** Trình duyệt chuyển sang màn OTP sau khi mật khẩu đúng, chỉ giữ challenge có thời hạn. */
  async startLogin(body: { username?: unknown; password?: unknown; force?: unknown } | null | undefined, ip?: string) {
    const user = await this.validateLogin(body, ip);
    try { return await this.completeLogin(user, undefined, body?.force === true, ip, undefined, true); }
    catch (error) {
      if (error instanceof UnauthorizedException && (error.getResponse() as { code?: string }).code === "MFA_REQUIRED" && this.challenges) return this.challenges.issue(user);
      throw error;
    }
  }

  async verifyLoginMfa(body: { challengeToken?: unknown; otp?: unknown; force?: unknown } | null | undefined, ip?: string) {
    if (!this.challenges || !this.mfa) throw invalidLoginChallenge();
    if (body?.force !== undefined && typeof body.force !== "boolean") throw validationError("force", "Giá trị force phải là boolean.");
    const challenge = await this.challenges.attempt(body?.challengeToken, ip);
    const user = await this.prisma.user.findUnique({ where: { id: challenge.userId }, select: { id: true, username: true, passwordHash: true, fullName: true, role: true, unitId: true, isActive: true, mustChangePassword: true, credentialVersion: true, vneidSubject: true, vneidCitizenId: true, vneidFullName: true, vneidLevel: true, vneidLinkedAt: true, unit: { select: { isActive: true } } } });
    if (!user || !this.isUsable(user) || user.credentialVersion !== challenge.credentialVersion) { await this.challenges.cancel(body?.challengeToken); throw invalidLoginChallenge(); }
    const pair = await this.completeLogin(user, body?.otp, body?.force === true, ip, claim => this.challenges!.finish(body?.challengeToken, claim), true);
    if (challenge.loginMethod === "VNEID") {
      await this.audit?.record({ actorId: user.id, action: "LOGIN_VNEID_SUCCESS", entity: "User", entityId: user.id, after: { vneidSubject: user.vneidSubject, vneidLevel: user.vneidLevel, mfaVerified: true }, ip });
    }
    return pair;
  }

  cancelLoginMfa(body: { challengeToken?: unknown }) {
    if (!this.challenges) throw invalidLoginChallenge();
    return this.challenges.cancel(body.challengeToken);
  }

  /** Trả cấu hình VNeID hiện tại cùng danh sách 10 hồ sơ công dân mẫu và trạng thái liên kết (chỉ ở chế độ mock). */
  async getVneidConfig() {
    const mode = this.vneid?.mode ?? "disabled";
    const enabled = this.vneid?.isEnabled() ?? false;
    if (!enabled || !this.vneid) return { enabled: false, mode, demoAccounts: [] };
    const identities = this.vneid.listDemoIdentities();
    const linkedUsers = await this.prisma.user.findMany({
      where: { vneidSubject: { in: identities.map((item) => item.subject) } },
      select: {
        id: true, username: true, fullName: true, role: true, isActive: true, mustChangePassword: true, vneidSubject: true,
        unit: { select: { id: true, code: true, name: true, isActive: true } },
        mfa: { select: { enabledAt: true } },
      },
    });
    const mfaEnabled = this.config?.get<boolean>("MFA_ENABLED") !== false;
    const mfaRequiredRoles = new Set(String(this.config?.get("MFA_REQUIRED_ROLES") ?? "").split(",").map((item) => item.trim()).filter(Boolean));
    const bySubject = new Map(linkedUsers.map((user) => [user.vneidSubject!, user]));
    return {
      enabled: true,
      mode,
      demoAccounts: identities.map((item) => {
        const account = bySubject.get(item.subject);
        const linkedActive = account ? account.isActive && (account.role === "ADMIN" || Boolean(account.unit?.isActive)) : false;
        const linkedMfaEnabled = Boolean(account?.mfa?.enabledAt);
        const mfaEnrollmentPending = Boolean(account && mfaEnabled && mfaRequiredRoles.has(account.role) && !linkedMfaEnabled);
        const linkedMustOnboard = Boolean(account && linkedActive && (account.mustChangePassword || mfaEnrollmentPending));
        return {
          ...item,
          linked: Boolean(account),
          linkedUserId: account?.id ?? null,
          linkedUsername: account?.username ?? null,
          linkedRole: account?.role ?? null,
          linkedActive,
          linkedMfaEnabled,
          linkedMustOnboard,
          linkedReady: Boolean(account && linkedActive && !linkedMustOnboard),
          linkedUnitName: account?.unit?.name ?? null,
        };
      }),
    };
  }

  /** Đăng nhập mô phỏng bằng 1 trong 10 tài khoản VNeID mẫu đã liên kết vào tài khoản đã hoàn tất kích hoạt lần đầu. */
  async vneidMockLogin(body: { subject?: unknown; force?: unknown } | null | undefined, ip?: string) {
    if (!this.vneid?.isEnabled()) {
      throw new BadRequestException({ statusCode: 400, code: "VNEID_DISABLED", message: "Cổng đăng nhập VNeID mô phỏng hiện đang tắt.", details: [] });
    }
    if (typeof body?.subject !== "string" || !body.subject.trim()) {
      throw validationError("subject", "Vui lòng chọn tài khoản VNeID.");
    }
    if (body.force !== undefined && typeof body.force !== "boolean") {
      throw validationError("force", "Giá trị force phải là boolean.");
    }
    const profile = this.vneid.verifyDemoIdentity(body.subject);
    if (!profile) {
      throw new UnauthorizedException({ statusCode: 401, code: "VNEID_INVALID", message: "Tài khoản VNeID mô phỏng không hợp lệ.", details: [] });
    }
    const user = await this.prisma.user.findUnique({
      where: { vneidSubject: profile.subject },
      select: {
        id: true, username: true, passwordHash: true, fullName: true, role: true, unitId: true,
        isActive: true, mustChangePassword: true, credentialVersion: true,
        vneidSubject: true, vneidCitizenId: true, vneidFullName: true, vneidLevel: true, vneidLinkedAt: true,
        unit: { select: { isActive: true } },
      },
    });
    if (!user) {
      await this.audit?.record({ actorId: null, action: "LOGIN_FAILED", entity: "User", entityId: profile.subject, ip });
      throw new UnauthorizedException({ statusCode: 401, code: "VNEID_NOT_LINKED", message: "Tài khoản VNeID này chưa được liên kết. Lần đăng nhập đầu tiên, hãy dùng tên đăng nhập và mật khẩu đã cấp qua email để kích hoạt và liên kết VNeID.", details: [] });
    }
    if (!user.isActive) {
      await this.audit?.record({ actorId: user.id, action: "LOGIN_FAILED", entity: "User", entityId: user.id, ip });
      throw new UnauthorizedException({ statusCode: 401, code: "VNEID_ACCOUNT_LOCKED", message: "Tài khoản gắn với VNeID này đang bị khóa hoặc đã bàn giao cho cán bộ khác.", details: [] });
    }
    if (!this.isUsable(user)) {
      await this.audit?.record({ actorId: user.id, action: "LOGIN_FAILED", entity: "User", entityId: user.id, ip });
      throw new UnauthorizedException({ statusCode: 401, code: "VNEID_UNIT_LOCKED", message: "Đơn vị của tài khoản này đang bị khóa.", details: [] });
    }
    if (user.mustChangePassword) {
      await this.audit?.record({ actorId: user.id, action: "LOGIN_FAILED", entity: "User", entityId: user.id, ip });
      throw new ForbiddenException({ statusCode: 403, code: "VNEID_FIRST_LOGIN_REQUIRED", message: "Lần đăng nhập đầu tiên cần dùng tên đăng nhập và mật khẩu đã cấp qua email để đổi mật khẩu, liên kết VNeID và bật xác thực hai bước.", details: [] });
    }
    if (this.mfa) {
      const mfaStatus = await this.mfa.status(user);
      if (mfaStatus.mfaAvailable && mfaStatus.mfaEnrollmentRequired) {
        await this.audit?.record({ actorId: user.id, action: "LOGIN_FAILED", entity: "User", entityId: user.id, ip });
        throw new ForbiddenException({ statusCode: 403, code: "VNEID_MFA_REQUIRED", message: "Tài khoản chưa hoàn tất bật xác thực hai bước (2FA). Hãy đăng nhập bằng tên đăng nhập và mật khẩu để hoàn tất thiết lập 2FA trước khi đăng nhập bằng VNeID.", details: [] });
      }
    }
    try {
      const pair = await this.completeLogin(user, undefined, body.force === true, ip, undefined, true);
      await this.audit?.record({ actorId: user.id, action: "LOGIN_VNEID_SUCCESS", entity: "User", entityId: user.id, after: { vneidSubject: profile.subject, vneidLevel: profile.level, mfaVerified: false }, ip });
      return pair;
    } catch (error) {
      if (error instanceof UnauthorizedException && (error.getResponse() as { code?: string }).code === "MFA_REQUIRED" && this.challenges) {
        return this.challenges.issue(user, "VNEID");
      }
      throw error;
    }
  }

  private async completeLogin(user: SafeUser & { passwordHash: string }, otp: unknown, force: boolean, ip?: string, finishChallenge?: (claim: () => Promise<void>) => Promise<void>, autoReplace = false) {
    const sid = randomUUID();
    let replacing = force;
    const claimSession = async () => {
      if (!this.sessions || await this.sessions.claim(user.id, sid, replacing)) return;
      // Callback chỉ chạy sau mật khẩu và MFA hợp lệ. Thay phiên trong cùng lượt xác thực,
      // không yêu cầu trình duyệt gửi lại OTP/mã khôi phục đã dùng.
      if (autoReplace) {
        replacing = true;
        if (await this.sessions.claim(user.id, sid, true)) return;
      }
      throw new ConflictException({ statusCode: 409, code: "SESSION_ACTIVE_ELSEWHERE", message: "Không thể thay thế phiên đăng nhập. Vui lòng đăng nhập lại.", details: [] });
    };
    const claim = () => finishChallenge ? finishChallenge(claimSession) : claimSession();
    try {
      if (this.mfa) await this.mfa.verifyLogin(user, otp, claim, ip); else await claim();
      return await this.createTokenPair(user, sid, replacing, ip);
    }
    catch (error) { await this.sessions?.release(user.id, sid); throw error; }
  }
  /** Trả hồ sơ an toàn cùng đơn vị hiện tại sau khi kiểm tra tài khoản vẫn hoạt động */
  async getMe(userId: string) {
    const user = await this.findValidUser(userId);
    if (!user) throw invalidCredentials();
    return { ...await this.safeUser(user), unit: user.unit ? { id: user.unit.id, code: user.unit.code, name: user.unit.name, unitType: user.unit.unitType } : null };
  }
  /** Xoay vòng refresh token bằng cập nhật có điều kiện trong giao dịch
   * Nếu token đã dùng hoặc hai yêu cầu tranh chấp, thu hồi tất cả phiên rồi commit trước khi trả lỗi
   * Token hết hạn và token không tồn tại không làm thay đổi phiên khác của người dùng
   */
  async refresh(body: { refreshToken?: unknown } | null | undefined) {
    const token = requireRefreshToken(body);
    if (this.config?.get<boolean>("MFA_ENABLED") !== false && token.startsWith("mfa-off.")) throw invalidRefreshToken();
    const now = new Date();
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash: hashRefreshToken(token) }, select: { id: true, userId: true, sessionId: true, expiresAt: true, revokedAt: true } });
    if (!stored || !stored.sessionId || stored.expiresAt <= now) throw invalidRefreshToken();
    const sid = stored.sessionId;
    const user = await this.findValidUser(stored.userId);
    if (!user) throw invalidRefreshToken();
    if (stored.revokedAt) {
      // Thu hồi các phiên còn lại trước khi trả lỗi để giao dịch không bị hoàn tác
      await this.prisma.refreshToken.updateMany({ where: { userId: user.id, sessionId: sid, revokedAt: null }, data: { revokedAt: now } });
      throw invalidRefreshToken();
    }
    try { await this.sessions?.check(user.id, sid); }
    catch (error) {
      if (error instanceof UnauthorizedException) await this.prisma.refreshToken.updateMany({ where: { userId: user.id, sessionId: sid, revokedAt: null }, data: { revokedAt: now } });
      throw error;
    }
    // Cho phép khôi phục trang đổi mật khẩu sau reload; JwtAuthGuard vẫn chặn mọi API nghiệp vụ.
    const next = this.createRefreshToken();
    const accessToken = await this.signAccessToken(user, sid);
    const rotated = await this.prisma.$transaction(async (tx) => {
      // Serialize với đổi/reset mật khẩu và logout, rồi xác minh lại phiên bản sau khi giữ khóa.
      await tx.$executeRaw`SELECT 1 FROM "users" WHERE "id" = ${user.id}::uuid FOR UPDATE`;
      const current = await tx.user.findUnique({ where: { id: user.id }, select: { credentialVersion: true, isActive: true } });
      if (!current?.isActive || current.credentialVersion !== user.credentialVersion) return "credentials-changed";
      await this.sessions?.check(user.id, sid);
      const result = await tx.refreshToken.updateMany({ where: { id: stored.id, revokedAt: null, expiresAt: { gt: now } }, data: { revokedAt: now } });
      if (result.count !== 1) {
        await tx.refreshToken.updateMany({ where: { userId: user.id, sessionId: sid, revokedAt: null }, data: { revokedAt: now } });
        return false;
      }
      await tx.refreshToken.create({ data: { id: randomUUID(), userId: user.id, sessionId: sid, tokenHash: hashRefreshToken(next), expiresAt: new Date(now.getTime() + this.refreshTtl * 1000), createdAt: now } });
      return true;
    });
    if (rotated === "credentials-changed") throw invalidRefreshToken();
    if (!rotated) { await this.sessions?.release(user.id, sid); throw invalidRefreshToken(); }
    return { ...await this.sessions?.check(user.id, sid), accessToken, refreshToken: next, tokenType: "Bearer", expiresIn: this.accessTtl, user: await this.safeUser(user) };
  }
  /** Thu hồi riêng token gửi lên, trả thành công cả khi token đã thu hồi hoặc không tồn tại */
  activity(user: AuthenticatedUser) {
    if (!user.sid || !this.sessions) throw invalidRefreshToken();
    return this.sessions.check(user.id, user.sid, true);
  }

  async logout(body: { refreshToken?: unknown } | null | undefined, entireSession = false) {
    const tokenHash = hashRefreshToken(requireRefreshToken(body));
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash }, select: { userId: true, sessionId: true, revokedAt: true } });
    if (entireSession && stored?.sessionId) {
      await this.prisma.$transaction(async tx => {
        await tx.$executeRaw`SELECT 1 FROM "users" WHERE "id" = ${stored.userId}::uuid FOR UPDATE`;
        await tx.refreshToken.updateMany({ where: { userId: stored.userId, sessionId: stored.sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
      });
      await this.sessions?.release(stored.userId, stored.sessionId, true);
      return { success: true };
    }
    const revoked = await this.prisma.refreshToken.updateMany({ where: { tokenHash, revokedAt: null }, data: { revokedAt: new Date() } });
    // Rotation có thể đã thu hồi token giữa lúc đọc và cập nhật; không giải phóng phiên mới trong trường hợp đó.
    if (revoked.count === 1 && stored?.sessionId && !stored.revokedAt) await this.sessions?.release(stored.userId, stored.sessionId, true);
    return { success: true };
  }
  /** Đổi mật khẩu và cấp phiên thay thế trong cùng giao dịch để phiên cũ không còn hiệu lực
   * Kiểm tra số ký tự Unicode và số byte UTF-8 riêng vì bcrypt chỉ xét 72 byte đầu
   * So cả hash cũ để ngăn mật khẩu khác chuỗi nhưng tương đương sau khi bcrypt cắt byte
   */
  async changePassword(currentUser: AuthenticatedUser, body: { currentPassword?: unknown; newPassword?: unknown } | null | undefined, ip?: string) {
    if (typeof body?.currentPassword !== "string" || !isNotBlankText(body.currentPassword)) throw validationError("currentPassword", "Mật khẩu hiện tại là bắt buộc.");
    if (typeof body.newPassword !== "string") throw validationError("newPassword", "Mật khẩu mới phải là chuỗi.");
    if (!currentUser.sid) throw invalidCredentials();
    const password = body.newPassword;
    const initialPassword = this.config?.get<string>("INITIAL_ACCOUNT_PASSWORD") ?? "12345678";
    const strengthError = validateStrongPassword(password, undefined, initialPassword);
    if (strengthError) throw validationError("newPassword", strengthError);
    const user = await this.prisma.user.findUnique({ where: { id: currentUser.id }, select: { id: true, username: true, passwordHash: true, fullName: true, role: true, unitId: true, isActive: true, mustChangePassword: true, credentialVersion: true, vneidSubject: true, vneidCitizenId: true, vneidFullName: true, vneidLevel: true, vneidLinkedAt: true } });
    if (!user || !user.isActive) throw invalidCredentials();
    if (!await bcrypt.compare(body.currentPassword, user.passwordHash)) throw validationError("currentPassword", "Mật khẩu hiện tại không chính xác.");
    const userStrengthError = validateStrongPassword(password, user.username, initialPassword);
    if (userStrengthError || await bcrypt.compare(password, user.passwordHash)) {
      throw validationError("newPassword", userStrengthError ?? "Mật khẩu mới phải khác mật khẩu hiện tại.");
    }
    const now = new Date();
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const refreshToken = this.createRefreshToken();
    const nextUser = { ...user, mustChangePassword: false, credentialVersion: user.credentialVersion + 1 };
    const accessToken = await this.signAccessToken(nextUser, currentUser.sid);
    const updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.user.updateMany({ where: { id: user.id, passwordHash: user.passwordHash, credentialVersion: user.credentialVersion }, data: { passwordHash, mustChangePassword: false, credentialVersion: { increment: 1 }, passwordChangedAt: now, updatedAt: now } });
      if (changed.count !== 1) throw validationError("currentPassword", "Mật khẩu đã thay đổi, vui lòng thử lại.");
      // Phiên bản mới hủy toàn bộ ciphertext/token mời cũ ngay trong giao dịch đổi mật khẩu
      await this.credentials?.cancelForUser(tx, user.id, now);
      await tx.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: now } });
      await tx.refreshToken.create({ data: { id: randomUUID(), userId: user.id, sessionId: currentUser.sid, tokenHash: hashRefreshToken(refreshToken), expiresAt: new Date(now.getTime() + this.refreshTtl * 1000), createdAt: now } });
      await this.audit?.record({ actorId: user.id, action: "PASSWORD_CHANGED", entity: "User", entityId: user.id, ip }, tx);
      return { ...user, mustChangePassword: false, credentialVersion: user.credentialVersion + 1 };
    });
    await this.cache?.invalidateUser(user.id);
    return { ...await this.sessions?.check(currentUser.id, currentUser.sid!), accessToken, refreshToken, tokenType: "Bearer", expiresIn: this.accessTtl, user: await this.safeUser(updated) };
  }
}
