import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, UnprocessableEntityException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../../prisma/prisma.service.js";
import { EmailNotificationProvider, WebPushNotificationProvider } from "./real-notification-providers.js";
import type { NotificationSendResult } from "./notification-provider.js";
import { AuditService } from "../../common/services/audit.service.js";
import { drainQueue } from "../../common/services/queue-runner.js";
import { legacyJobsEnabled } from "../../common/jobs/job-mode.js";
import { isEncodedPasswordHash, temporaryPassword } from "../../common/security/temporary-password.js";

type CredentialPayload = { username: string; password: string; email: string | null; invitationUrl: string };
type Claim = { id: string; claim_token: string };
type CredentialInput = { userId: string; version: number; username: string; password: string; email: string | null };
const EXPIRY_MS = 48 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;

/** Không trả bản ghi thô khi chưa có lần cấp hoặc đã hết hiệu lực */
function missingDispatch() { return new NotFoundException({ code: "CREDENTIAL_DISPATCH_NOT_FOUND", message: "Không tìm thấy lượt cấp thông tin đăng nhập còn hiệu lực.", details: [] }); }

@Injectable()
export class CredentialDispatchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CredentialDispatchService.name);
  private timer?: ReturnType<typeof setInterval>;
  private processing = false;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(EmailNotificationProvider) private readonly email: EmailNotificationProvider,
    @Inject(WebPushNotificationProvider) private readonly push: WebPushNotificationProvider,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Khởi động quét việc đã commit; interval nhỏ chỉ giúp lấy việc, mọi quyền gửi được kiểm lại tại DB */
  onModuleInit(): void {
    if (!legacyJobsEnabled(this.config)) return;
    this.timer = setInterval(() => { void this.dispatchPending().catch(() => this.logger.error("Không thể xử lý hàng đợi cấp thông tin đăng nhập; hệ thống sẽ thử lại")); }, 5000);
    this.timer.unref?.();
  }

  /** Dừng lượt quét khi Nest đóng; lease đã lưu cho phép tiến trình khác nhận lại sau hạn */
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }

  /** Lấy khóa mã hóa cố định từ cấu hình; không ghi giá trị này hoặc payload vào log */
  private key(): Buffer | null {
    const encoded = this.config.get<string>("CREDENTIALS_ENCRYPTION_KEY");
    return encoded ? Buffer.from(encoded, "base64") : null;
  }

  /** Mã hóa riêng cho mỗi lượt gửi, gắn payload với tài khoản và phiên bản mật khẩu. */
  private encryptedPayload(input: CredentialInput) {
    if (isEncodedPasswordHash(input.password)) throw new Error("Mật khẩu tạm được cấp phải là mật khẩu đăng nhập dạng rõ.");
    const key = this.key();
    if (!key) return null;
    const token = randomBytes(48).toString("base64url");
    const base = (this.config.get<string>("PUBLIC_APP_URL") || this.config.get<string>("WEB_ORIGINS")?.split(",")[0] || this.config.get<string>("CORS_ORIGINS")?.split(",")[0] || "http://localhost:5173").trim().replace(/\/$/, "");
    const payload: CredentialPayload = { username: input.username, password: input.password, email: input.email, invitationUrl: `${base}/onboarding/web-push#token=${token}` };
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(Buffer.from(`${input.userId}:${input.version}`));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]).toString("base64");
    const authTag = cipher.getAuthTag().toString("base64");
    return { ciphertext, nonce: nonce.toString("base64"), authTag, keyId: createHash("sha256").update(key).digest("hex").slice(0, 16), token };
  }

  /** Xếp tự động cùng transaction tạo/reset/import; worker gửi sau commit, không cần xác nhận email. */
  async enqueue(tx: Prisma.TransactionClient, input: CredentialInput): Promise<boolean> {
    const channels = [
      ...(this.config.get<boolean>("EMAIL_ENABLED") === true ? ["EMAIL"] : []),
      ...(this.config.get<boolean>("WEB_PUSH_ENABLED") === true ? ["WEB_PUSH"] : []),
    ];
    if (!channels.length) return false;
    const encrypted = this.encryptedPayload(input);
    if (!encrypted) return false;
    const { token, ...payload } = encrypted;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + EXPIRY_MS);
    const id = randomUUID();
    // Email đã được ADMIN khai báo qua luồng tạo/reset/import được xếp gửi ngay sau commit.
    // Snapshot và kiểm lại email/version trong worker ngăn gửi credential cũ sang địa chỉ mới.
    await tx.credentialDispatch.create({ data: {
      id, userId: input.userId, credentialVersion: input.version, ...payload, expiresAt, createdAt: now,
      emailConfirmedAt: channels.includes("EMAIL") && input.email ? now : null,
      deliveries: { create: channels.map((channel) => ({
        id: randomUUID(), channel, status: channel === "EMAIL" && !input.email ? "SKIPPED" : "PENDING",
        errorCode: channel === "WEB_PUSH" ? "NO_SUBSCRIPTION" : input.email ? null : "RECIPIENT_MISSING",
        createdAt: now, updatedAt: now,
      })) },
    } });
    if (channels.includes("WEB_PUSH")) await tx.onboardingToken.create({ data: { id: randomUUID(), userId: input.userId, purpose: "WEB_PUSH", credentialVersion: input.version, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt, createdAt: now } });
    return true;
  }

  /** Hủy mọi dispatch cũ và xóa bộ ba giải mã trong cùng transaction đổi/reset/khóa user
   * Trạng thái từng kênh còn lại để Admin phân biệt việc đã gửi và việc bị hủy
   */
  async cancelForUser(tx: Prisma.TransactionClient, userId: string, now = new Date()): Promise<void> {
    await tx.credentialDispatch.updateMany({ where: { userId, canceledAt: null }, data: { canceledAt: now, ciphertext: null, nonce: null, authTag: null } });
    await tx.credentialDelivery.updateMany({ where: { dispatch: { userId }, status: "PENDING" }, data: { status: "SKIPPED", errorCode: "CREDENTIAL_CHANGED", claimToken: null, claimedAt: null, leaseUntil: null, nextAttemptAt: null, updatedAt: now } });
    await tx.onboardingToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
  }

  /** Route cũ nay gửi lại email khi người nhận chưa đổi mật khẩu, kể cả lượt trước đã gửi/hết hạn.
   * Không thay mật khẩu, không gọi provider trong request và không trả bí mật cho Admin.
   */
  async confirmEmail(userId: string, email: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: userId }, select: { username: true, passwordHash: true, email: true, isActive: true, credentialVersion: true, mustChangePassword: true } });
      if (!user) throw missingDispatch();
      if (!user.email || user.email !== email.trim().toLowerCase()) throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Email xác nhận không khớp tài khoản hiện tại.", details: [{ field: "email", messages: ["Hãy kiểm tra đúng địa chỉ email trước khi xác nhận gửi."] }] });
      if (!user.isActive || !user.mustChangePassword) throw new UnprocessableEntityException({ code: "CREDENTIAL_RESEND_NOT_ALLOWED", message: "Chỉ gửi lại cho tài khoản đang hoạt động và chưa đổi mật khẩu ban đầu.", details: [] });
      if (this.config.get<boolean>("EMAIL_ENABLED") !== true || !this.key()) throw new UnprocessableEntityException({ code: "CREDENTIAL_DELIVERY_REQUIRED", message: "Kênh email chưa được cấu hình; hãy kiểm tra cấu hình gửi email.", details: [] });
      const dispatch = await tx.credentialDispatch.findUnique({ where: { userId_credentialVersion: { userId, credentialVersion: user.credentialVersion } }, include: { deliveries: true } });
      // Không đoán mật khẩu tài khoản cũ: chỉ dùng payload còn hợp lệ hoặc mật khẩu ban đầu khớp bản băm.
      let password = temporaryPassword();
      if (dispatch?.ciphertext && !dispatch.canceledAt) {
        try { password = this.decrypt(dispatch).password; } catch { /* Có thể tái tạo payload mặc định nếu khóa đã đổi. */ }
      }
      if (typeof password !== "string" || !password || isEncodedPasswordHash(password) || !await bcrypt.compare(password, user.passwordHash)) throw new UnprocessableEntityException({ code: "CREDENTIAL_RESET_REQUIRED", message: "Không còn thông tin đăng nhập để gửi lại. Hãy đặt lại mật khẩu tài khoản trước.", details: [] });
      const now = new Date();
      const expiresAt = new Date(now.getTime() + EXPIRY_MS);
      const { token, ...payload } = this.encryptedPayload({ userId, version: user.credentialVersion, username: user.username, password, email: user.email })!;
      const dispatchId = dispatch?.id ?? randomUUID();
      if (dispatch) {
        await tx.credentialDispatch.update({ where: { id: dispatchId }, data: { ...payload, emailConfirmedAt: now, expiresAt, canceledAt: null } });
        // ID mới phân biệt resend có chủ ý với retry; provider không loại thư mới là thư đã gửi.
        await tx.credentialDelivery.deleteMany({ where: { dispatchId, channel: "EMAIL" } });
        await tx.credentialDelivery.create({ data: { id: randomUUID(), dispatchId, channel: "EMAIL", status: "PENDING", createdAt: now, updatedAt: now } });
      } else {
        await tx.credentialDispatch.create({ data: { id: dispatchId, userId, credentialVersion: user.credentialVersion, ...payload, emailConfirmedAt: now, expiresAt, createdAt: now,
          deliveries: { create: { id: randomUUID(), channel: "EMAIL", status: "PENDING", createdAt: now, updatedAt: now } } } });
      }
      if (this.config.get<boolean>("WEB_PUSH_ENABLED") === true) {
        await tx.onboardingToken.updateMany({ where: { userId, purpose: "WEB_PUSH", usedAt: null }, data: { usedAt: now } });
        await tx.onboardingToken.create({ data: { id: randomUUID(), userId, purpose: "WEB_PUSH", credentialVersion: user.credentialVersion, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt, createdAt: now } });
      }
      await this.audit.record({ actorId, action: "CREDENTIAL_EMAIL_RESENT", entity: "CredentialDispatch", entityId: dispatchId, after: { channel: "EMAIL" } }, tx);
      return this.status(userId, tx);
    }, { timeout: 10_000 });
  }

  /** Chỉ trả trạng thái kênh cho Admin, không đưa ciphertext, token mời hoặc email vào API */
  async status(userId: string, tx: Prisma.TransactionClient = this.prisma) {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { credentialVersion: true, credentialsSentAt: true, mustChangePassword: true } });
    if (!user) throw missingDispatch();
    const dispatch = await tx.credentialDispatch.findUnique({ where: { userId_credentialVersion: { userId, credentialVersion: user.credentialVersion } }, select: { id: true, expiresAt: true, canceledAt: true, deliveries: { select: { channel: true, status: true, errorCode: true, attemptCount: true, sentAt: true }, orderBy: { channel: "asc" } } } });
    const channels = dispatch?.deliveries ?? [];
    const allRequiredChannelsSent = channels.length > 0 && channels.every((item) => item.status === "SENT");
    const status = !user.mustChangePassword ? "COMPLETED" : !dispatch ? "NOT_CONFIGURED" : allRequiredChannelsSent ? "SENT"
      : dispatch.canceledAt ? "CANCELED" : dispatch.expiresAt <= new Date() ? "EXPIRED" : channels.some((item) => item.status === "PENDING") ? "QUEUED"
      : channels.some((item) => item.status === "FAILED") ? "FAILED" : "SKIPPED";
    return { credentialsSentAt: user.credentialsSentAt, mustChangePassword: user.mustChangePassword, allRequiredChannelsSent, channels, expiresAt: dispatch?.expiresAt ?? null, status, zaloZnsAvailable: false };
  }

  /** Đặt lại một delivery EMAIL/WEB_PUSH đã thất bại khi cùng dispatch còn hạn và ciphertext còn dùng được
   * Đầu vào là user/channel từ route ADMIN, đầu ra chỉ xác nhận trạng thái PENDING; provider vẫn chạy riêng ở worker
   * WEB_PUSH cần thiết bị đang đăng ký, còn ZNS bị loại khỏi API này
   */
  async retryChannel(userId: string, channel: "EMAIL" | "WEB_PUSH", actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: userId }, select: { credentialVersion: true, isActive: true, mustChangePassword: true } });
      if (!user) throw missingDispatch();
      const dispatch = await tx.credentialDispatch.findUnique({ where: { userId_credentialVersion: { userId, credentialVersion: user.credentialVersion } }, include: { deliveries: true } });
      const delivery = dispatch?.deliveries.find((item) => item.channel === channel);
      if (!dispatch || dispatch.canceledAt || dispatch.expiresAt <= new Date() || !dispatch.ciphertext || !user.isActive || !user.mustChangePassword || !delivery) throw missingDispatch();
      if (delivery.status !== "FAILED") throw new ConflictException({ code: "CREDENTIAL_DELIVERY_NOT_FAILED", message: "Kênh này chưa ở trạng thái thất bại để thử lại.", details: [] });
      if (channel === "WEB_PUSH" && !await this.push.resolveRecipient(userId)) throw new UnprocessableEntityException({ code: "NO_SUBSCRIPTION", message: "Tài khoản chưa có thiết bị Web Push đang hoạt động.", details: [] });
      const now = new Date();
      await tx.credentialDelivery.update({ where: { id: delivery.id }, data: { status: "PENDING", attemptCount: 0, errorCode: null, nextAttemptAt: null, claimedAt: null, leaseUntil: null, claimToken: null, updatedAt: now } });
      await this.audit.record({ actorId, action: "CREDENTIAL_DELIVERY_RETRIED", entity: "CredentialDelivery", entityId: delivery.id, after: { channel } }, tx);
      return { userId, channel, status: "PENDING" as const };
    });
  }

  /** Giải mã chỉ bên trong worker hoặc xác nhận Admin; AAD chặn đổi payload giữa user/version */
  private decrypt(dispatch: { userId: string; credentialVersion: number; ciphertext: string | null; nonce: string | null; authTag: string | null; keyId: string }): CredentialPayload {
    const key = this.key();
    if (!key || !dispatch.ciphertext || !dispatch.nonce || !dispatch.authTag || createHash("sha256").update(key).digest("hex").slice(0, 16) !== dispatch.keyId) throw new Error("Không thể giải mã thông tin cấp tài khoản do thiếu khóa phù hợp");
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(dispatch.nonce, "base64"));
    decipher.setAAD(Buffer.from(`${dispatch.userId}:${dispatch.credentialVersion}`));
    decipher.setAuthTag(Buffer.from(dispatch.authTag, "base64"));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(dispatch.ciphertext, "base64")), decipher.final()]).toString("utf8")) as CredentialPayload;
  }

  /** Claim một việc có hạn bằng SKIP LOCKED để nhiều worker không lấy cùng delivery */
  async claimOne(): Promise<Claim | null> {
    const token = randomUUID();
    const rows = await this.prisma.$transaction((tx) => tx.$queryRaw<Claim[]>`
      UPDATE credential_deliveries AS d SET claimed_at = clock_timestamp(), lease_until = clock_timestamp() + interval '30 seconds', claim_token = ${token}::uuid, updated_at = clock_timestamp()
      WHERE d.id = (SELECT id FROM credential_deliveries WHERE status = 'PENDING'
        AND (next_attempt_at IS NULL OR next_attempt_at <= clock_timestamp())
        AND (lease_until IS NULL OR lease_until <= clock_timestamp())
        ORDER BY next_attempt_at NULLS FIRST, created_at, id FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING d.id, d.claim_token
    `);
    return rows[0] ?? null;
  }

  /** Kiểm và giải mã dưới khóa user, nhả connection trước I/O rồi hoàn tất có điều kiện.
   * Reset có thể hủy claim trong lúc gửi; kết quả đến muộn không được ghi đè phiên bản mới.
   */
  async processClaim(claim: Claim): Promise<void> {
    const prepared = await this.prisma.$transaction(async (tx) => {
      const initial = await tx.credentialDelivery.findUnique({ where: { id: claim.id }, select: { dispatch: { select: { userId: true } } } });
      if (!initial) return;
      await tx.$executeRaw`SELECT 1 FROM users WHERE id = ${initial.dispatch.userId}::uuid FOR UPDATE`;
      const delivery = await tx.credentialDelivery.findUnique({ where: { id: claim.id }, include: { dispatch: { include: { user: { select: { credentialVersion: true, mustChangePassword: true, isActive: true, email: true } } } } } });
      if (!delivery || delivery.claimToken !== claim.claim_token || delivery.status !== "PENDING") return;
      const dispatch = delivery.dispatch;
      const now = new Date();
      if (dispatch.canceledAt || dispatch.expiresAt <= now || !dispatch.user.isActive || !dispatch.user.mustChangePassword || dispatch.user.credentialVersion !== dispatch.credentialVersion || !dispatch.ciphertext) {
        await this.finish(tx, claim, delivery.attemptCount, { kind: "skip", reasonCode: "CREDENTIAL_CHANGED", message: "Thông tin đăng nhập đã thay đổi." });
        await tx.credentialDispatch.update({ where: { id: dispatch.id }, data: { canceledAt: now, ciphertext: null, nonce: null, authTag: null } });
        return;
      }
      let payload: CredentialPayload;
      try { payload = this.decrypt(dispatch); }
      catch { await this.finish(tx, claim, delivery.attemptCount, { kind: "skip", reasonCode: "KEY_UNAVAILABLE", message: "Không thể giải mã thông tin cấp tài khoản." }); return; }
      if (typeof payload.password !== "string" || !payload.password || isEncodedPasswordHash(payload.password)) {
        await this.finish(tx, claim, delivery.attemptCount, { kind: "skip", reasonCode: "INVALID_TEMPORARY_PASSWORD", message: "Mật khẩu tạm không hợp lệ; cần đặt lại mật khẩu tài khoản." });
        return;
      }
      if (delivery.channel === "EMAIL" && (!dispatch.user.email || payload.email !== dispatch.user.email)) {
        await this.finish(tx, claim, delivery.attemptCount, { kind: "skip", reasonCode: "CREDENTIAL_CHANGED", message: "Địa chỉ email nhận thông tin đăng nhập đã thay đổi." }); return;
      }
      const loginUrl = new URL("/login", payload.invitationUrl).href;
      const body = `Tên đăng nhập: ${payload.username}\nMật khẩu tạm: ${payload.password}\nĐăng nhập: ${loginUrl}\nKhi đăng nhập lần đầu, bạn cần đổi mật khẩu, liên kết định danh VNeID cá nhân và bật xác thực hai bước. Từ lần đăng nhập thứ 2 trở đi có thể đăng nhập bằng VNeID và xác thực hai bước.${delivery.channel === "EMAIL" && this.config.get<boolean>("WEB_PUSH_ENABLED") === true ? `\nĐăng ký thiết bị nhận thông báo: ${payload.invitationUrl}` : ""}`;
      return { delivery, dispatch, body, email: payload.email };
    }, { timeout: 10_000 });
    if (!prepared) return;
    const { delivery, dispatch, body } = prepared;
    const provider = delivery.channel === "EMAIL" ? this.email : this.push;
    let result: NotificationSendResult;
    try {
      const hasRecipient = await provider.resolveRecipient(dispatch.userId);
      // Kiểm lại sau mọi thao tác có thể chờ mạng/DB. Provider còn kiểm version/email sát lời gọi gửi.
      const current = await this.prisma.credentialDelivery.findFirst({ where: { id: claim.id, claimToken: claim.claim_token, status: "PENDING",
        dispatch: { canceledAt: null, expiresAt: { gt: new Date() }, credentialVersion: dispatch.credentialVersion,
          user: { isActive: true, mustChangePassword: true, credentialVersion: dispatch.credentialVersion } } } });
      if (!current) return;
      result = hasRecipient
        ? await provider.send({ userId: dispatch.userId, notificationId: delivery.id, title: "Thông tin đăng nhập hệ thống đánh giá", body, refType: "CREDENTIAL", refId: null,
          expiresAt: dispatch.expiresAt, credentialVersion: dispatch.credentialVersion, recipientEmail: prepared.email })
        : { kind: "skip", reasonCode: "RECIPIENT_MISSING", message: "Chưa có địa chỉ hoặc thiết bị nhận." };
    } catch { result = { kind: "retry", reasonCode: "PROVIDER_ERROR", message: "Không thể gửi thông tin đăng nhập, hệ thống sẽ thử lại." }; }
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM users WHERE id = ${dispatch.userId}::uuid FOR UPDATE`;
      const current = await tx.credentialDelivery.findUnique({ where: { id: claim.id }, include: { dispatch: { include: { user: true } } } });
      if (!current || current.claimToken !== claim.claim_token || current.status !== "PENDING") return;
      if (current.dispatch.canceledAt || current.dispatch.credentialVersion !== current.dispatch.user.credentialVersion || !current.dispatch.user.isActive || !current.dispatch.user.mustChangePassword) {
        await this.finish(tx, claim, current.attemptCount, { kind: "skip", reasonCode: "CREDENTIAL_CHANGED", message: "Thông tin đăng nhập đã thay đổi." });
        return;
      }
      if (delivery.channel === "WEB_PUSH" && result.kind === "skip" && result.reasonCode === "RECIPIENT_MISSING") { await this.defer(tx, claim, "NO_SUBSCRIPTION"); return; }
      await this.finish(tx, claim, current.attemptCount, result);
      if (result.kind === "sent") await tx.user.updateMany({ where: { id: dispatch.userId, credentialVersion: dispatch.credentialVersion, credentialsSentAt: null }, data: { credentialsSentAt: new Date() } });
      const unfinished = await tx.credentialDelivery.count({ where: { dispatchId: dispatch.id, status: { in: ["PENDING", "FAILED"] } } });
      if (unfinished === 0) await tx.credentialDispatch.update({ where: { id: dispatch.id }, data: { ciphertext: null, nonce: null, authTag: null } });
    }, { timeout: 10_000 });
  }

  /** Hoãn việc thiếu điều kiện nhận tới lượt sau mà không tiêu hao số lần gọi provider
   * Khi thiết bị được gắn, API đưa nextAttemptAt về null để worker lấy ngay
   */
  private async defer(tx: Prisma.TransactionClient, claim: Claim, code: string): Promise<void> {
    await tx.credentialDelivery.updateMany({ where: { id: claim.id, claimToken: claim.claim_token, status: "PENDING" }, data: { errorCode: code, nextAttemptAt: new Date(Date.now() + 5 * 60 * 1000), claimedAt: null, leaseUntil: null, claimToken: null, updatedAt: new Date() } });
  }

  /** Kết thúc theo claimToken để worker cũ không ghi đè; lỗi tạm thử tối đa năm lần trong TTL */
  private async finish(tx: Prisma.TransactionClient, claim: Claim, previous: number, result: NotificationSendResult): Promise<void> {
    const attempts = previous + 1;
    const retry = result.kind === "retry" && attempts < MAX_ATTEMPTS;
    const failed = result.kind === "skip" && ["PERMANENT_FAILURE", "PROVIDER_NOT_READY", "KEY_UNAVAILABLE", "INVALID_TEMPORARY_PASSWORD"].includes(result.reasonCode);
    await tx.credentialDelivery.updateMany({ where: { id: claim.id, claimToken: claim.claim_token, status: "PENDING" }, data: { status: result.kind === "sent" ? "SENT" : result.kind === "skip" ? failed ? "FAILED" : "SKIPPED" : retry ? "PENDING" : "FAILED", attemptCount: attempts, errorCode: result.kind === "sent" ? null : result.reasonCode, nextAttemptAt: retry ? new Date(Date.now() + Math.min(3600, 30 * 2 ** (attempts - 1)) * 1000) : null, claimedAt: null, leaseUntil: null, claimToken: null, messageId: result.kind === "sent" ? result.providerMessageId?.slice(0, 255) ?? null : null, sentAt: result.kind === "sent" ? new Date() : null, updatedAt: new Date() } });
  }

  /** Dọn payload quá hạn và lấy một lô nhỏ để giới hạn thời gian worker chiếm kết nối */
  async dispatchPending(limit = 1000): Promise<number> {
    if (this.processing) return 0;
    this.processing = true;
    try {
      const now = new Date();
      await this.prisma.credentialDispatch.updateMany({ where: { expiresAt: { lte: now }, ciphertext: { not: null } }, data: { canceledAt: now, ciphertext: null, nonce: null, authTag: null } });
      await this.prisma.credentialDelivery.updateMany({ where: { status: "PENDING", dispatch: { expiresAt: { lte: now } } }, data: { status: "SKIPPED", errorCode: "EXPIRED", claimToken: null, claimedAt: null, leaseUntil: null, nextAttemptAt: null, updatedAt: now } });
      return await drainQueue({ concurrency: this.config.get<number>("CREDENTIAL_WORKER_CONCURRENCY") ?? 5,
        budgetMs: this.config.get<number>("WORKER_BUDGET_MS") ?? 4000, limit,
        claim: () => this.claimOne(), process: (claim) => this.processClaim(claim),
        onError: () => this.logger.error("Không thể xử lý một lượt gửi thông tin đăng nhập, hệ thống sẽ thử lại"),
      });
    } finally { this.processing = false; }
  }
}
