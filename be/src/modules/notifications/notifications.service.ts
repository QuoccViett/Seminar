import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../../prisma/prisma.service.js";
import { RuntimeCache } from "../../common/services/runtime-cache.service.js";
import { afterCommit } from "../../prisma/commit-effects.js";
import { NOTIFICATION_PROVIDERS, type NotificationProvider, type NotificationSendResult } from "./notification-provider.js";
import type { NotificationQueryDto } from "./dto/notification-query.dto.js";
import type { NotificationPreferencesDto } from "./dto/notification-preferences.dto.js";
import { AuditService } from "../../common/services/audit.service.js";
import { drainQueue } from "../../common/services/queue-runner.js";
import { legacyJobsEnabled } from "../../common/jobs/job-mode.js";
import { emailEventBody, queueEmailEvent, queueSubmissionDigests, type EmailEvent } from "./email-event.js";
import { normalizeZaloPhone, resolveZaloDemoTemplate, ZALO_ZNS_DEMO_OA_NAME } from "./zalo-zns-mock.provider.js";
import type { ZaloDemoQueryDto } from "./dto/zalo-demo-query.dto.js";
import type { CurrentUser } from "../../common/decorators/current-user.js";

type Channel = "WEB_PUSH" | "EMAIL" | "ZALO_ZNS";
const CHANNELS: Channel[] = ["WEB_PUSH", "EMAIL", "ZALO_ZNS"];
const MAX_ATTEMPTS = 5;
type NotificationWithDeliveries = Prisma.NotificationGetPayload<{ include: { deliveries: true } }>;

/** Chuẩn hóa lỗi nghiệp vụ đầu vào để controller không trả thông báo tiếng Anh từ thư viện */
function invalid(field: string, message: string): BadRequestException {
  return new BadRequestException({ code: "VALIDATION_ERROR", message: "Dữ liệu gửi lên không hợp lệ.", details: [{ field, messages: [message] }] });
}

/** Dữ liệu nội bộ phải được tạo từ nghiệp vụ đã xác thực, không nhận title/body trực tiếp từ client
 * dedupeKey là khóa ổn định theo sự kiện; thiếu khóa nghĩa là cố ý tạo thông báo mới
 */
export interface NotifyUserInput {
  userId: string;
  type: string;
  title: string;
  body: string;
  dedupeKey?: string;
  refType?: string;
  refId?: string;
  channels?: Channel[];
  expiresAt?: Date;
  emailEvent?: EmailEvent;
}

type Claimed = { id: string; claim_token: string };

@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsService.name);
  private timer?: ReturnType<typeof setInterval>;
  private processing = false;

  /** Lưu snapshot fanout trong cùng transaction nghiệp vụ, không gọi provider.
   * Dedupe theo sự kiện + người nhận, tránh phụ thuộc thứ tự phân lô khi retry.
   */
  async enqueueMany(tx: Prisma.TransactionClient, inputs: NotifyUserInput[]): Promise<void> {
    if (!inputs.length) return;
    const unique = [...new Map(inputs.map((item) => [`${item.userId}:${item.dedupeKey ?? randomUUID()}`, item])).values()]
      .sort((left, right) => left.userId.localeCompare(right.userId) || (left.dedupeKey ?? "").localeCompare(right.dedupeKey ?? ""));
    await tx.notificationOutbox.createMany({ data: Array.from({ length: Math.ceil(unique.length / 100) }, (_, index) => {
      const batch = unique.slice(index * 100, index * 100 + 100);
      // Outbox được retry nguyên tử; dedupe cuối cùng vẫn là (user_id, dedupe_key) ở notifications.
      const serialized = JSON.stringify(batch);
      return { id: randomUUID(), dedupeKey: batch.every((item) => item.dedupeKey) ? createHash("sha256").update(serialized).digest("hex") : randomUUID(), payload: JSON.parse(serialized) as Prisma.InputJsonValue, createdAt: new Date() };
    }), skipDuplicates: true });
    for (const userId of new Set(inputs.map(input => input.userId))) this.invalidateAfterCommit(tx, userId);
  }

  /** Mỗi lô chỉ cần một lần đọc preference, hai bulk insert và một bulk audit.
   * Khóa SKIP LOCKED giữ nhiều worker độc lập; rollback giữ nguyên công việc chưa xử lý.
   */
  async flushOutbox(limit = 20): Promise<number> {
    let count = 0;
    while (count < limit) {
      const done = await this.prisma.$transaction(async (tx) => {
        const [job] = await tx.$queryRaw<{ id: string; payload: unknown }[]>`
          SELECT id, payload FROM notification_outbox WHERE processed_at IS NULL
          ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`;
        if (!job) return false;
        const inputs = (job.payload as (Omit<NotifyUserInput, "expiresAt"> & { expiresAt?: string })[])
          .map((item) => ({ ...item, expiresAt: item.expiresAt ? new Date(item.expiresAt) : undefined }));
        await this.deliverMany(tx, inputs);
        const now = new Date();
        await tx.notificationOutbox.update({ where: { id: job.id }, data: { processedAt: now } });
        return true;
      }, { timeout: 10_000, maxWait: 5000 });
      if (!done) break;
      count += 1;
    }
    return count;
  }

  /** Tiêm audit để mọi thông báo xếp hàng và kết quả worker đều có dấu vết hệ thống
   * Provider vẫn chỉ chạy ngoài giao dịch, không ghi nội dung hay địa chỉ người nhận vào audit
   */
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Optional() @Inject(NOTIFICATION_PROVIDERS) private readonly providers: NotificationProvider[] = [],
    @Inject(AuditService) private readonly audit: AuditService,
    @Optional() @Inject(RuntimeCache) private readonly cache?: RuntimeCache,
  ) {}

  /** Khởi động quét outbox đã lưu để việc đang chờ vẫn được nhận sau khi tiến trình khởi động lại
   * Mỗi nhịp tự chặn chồng lấn trong một tiến trình; nhiều tiến trình được DB khóa riêng
   */
  onModuleInit(): void {
    if (!legacyJobsEnabled(this.config)) return;
    this.timer = setInterval(() => { void this.dispatchPending().catch(() => this.logger.error("Không thể xử lý hàng đợi thông báo; hệ thống sẽ thử lại ở lượt sau")); }, 5000);
    this.timer.unref?.();
  }

  /** Dừng nhịp quét khi ứng dụng tắt; lease trong DB sẽ tự hết hạn nếu đang gửi dở */
  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Tạo hộp thư SYSTEM và các delivery trong cùng transaction của nghiệp vụ gọi
   * Khi có dedupeKey, INSERT ON CONFLICT giữ bản cũ nên retry hoặc hai transaction đồng thời không gửi lặp
   * ZNS chỉ xếp hàng khi hệ thống bật và cá nhân cho phép; Email/Push theo mặc định bật nếu chưa lưu preference
   */
  async deliverMany(tx: Prisma.TransactionClient, inputs: NotifyUserInput[]) {
    if (!inputs.length) return;
    const preferences = await tx.notificationPreference.findMany({ where: { userId: { in: inputs.map((item) => item.userId) } } });
    const enabled = new Map(preferences.map((item) => [`${item.userId}:${item.channel}`, item.enabled]));
    const now = new Date();
    const rows = inputs.map((item) => ({ id: randomUUID(), userId: item.userId, channel: "SYSTEM", type: item.type,
      title: item.title, body: item.body, refType: item.refType ?? null, refId: item.refId ?? null,
      dedupeKey: item.dedupeKey ?? null, expiresAt: item.expiresAt ?? null, createdAt: now }));
    const inserted = await tx.notification.createManyAndReturn({ data: rows, skipDuplicates: true, select: { id: true } });
    const ids = new Set(inserted.map((item) => item.id));
    const deliveries = rows.flatMap((row, index) => ids.has(row.id)
      ? [...new Set(inputs[index]!.channels ?? CHANNELS)]
        .filter((channel) => CHANNELS.includes(channel) && (channel !== "EMAIL" || !inputs[index]!.emailEvent) && (channel !== "ZALO_ZNS" || this.znsEnabled) && enabled.get(`${row.userId}:${channel}`) !== false)
        .map((channel) => ({ id: randomUUID(), notificationId: row.id, channel, status: "PENDING", createdAt: now, updatedAt: now }))
      : []);
    if (deliveries.length) await tx.notificationDelivery.createMany({ data: deliveries });
    const emailEvents = new Map<string, { input: typeof inputs[number]; items: typeof inputs }>();
    for (const [index, row] of rows.entries()) {
      const input = inputs[index]!;
      if (ids.has(row.id) && input.emailEvent && (input.channels ?? CHANNELS).includes("EMAIL") && enabled.get(`${row.userId}:EMAIL`) !== false) {
        const key = `${input.userId}:${input.emailEvent.key}`;
        const group = emailEvents.get(key) ?? { input, items: [] };
        group.items.push(input);
        emailEvents.set(key, group);
      }
    }
    const groups = [...emailEvents].sort(([a], [b]) => a.localeCompare(b)).map(([, group]) => group);
    const first = groups[0]?.input;
    if (groups.length > 1 && first?.type === "EVALUATION_SUBMITTED" && first.emailEvent?.repeatable &&
        groups.every(({ input, items }) => items.length === 1 && input.emailEvent?.key === first.emailEvent?.key &&
          input.title === first.title && input.body === first.body && !input.expiresAt)) {
      await queueSubmissionDigests(tx, groups.map(g => g.input.userId), first, first.emailEvent);
    } else {
      for (const { input, items } of groups) await queueEmailEvent(tx, input, input.emailEvent!, items);
    }
    await this.audit.recordMany(rows.filter((row) => ids.has(row.id)).map((row) => ({ actorId: null, action: "NOTIFICATION_QUEUED", entity: "Notification", entityId: row.id,
      after: { userId: row.userId, type: row.type, refType: row.refType, refId: row.refId, channels: deliveries.filter((item) => item.notificationId === row.id).map((item) => item.channel) } })), tx);
    for (const input of inputs) this.invalidateAfterCommit(tx, input.userId);
  }

  async notifyUser(tx: Prisma.TransactionClient, input: NotifyUserInput): Promise<NotificationWithDeliveries> {
    if (!input.userId || !input.type.trim() || !input.title.trim() || !input.body.trim()) throw invalid("notification", "Thông báo phải có người nhận, loại, tiêu đề và nội dung.");
    if (input.type.length > 100 || input.title.length > 255 || input.body.length > 4000 || (input.dedupeKey?.length ?? 0) > 255) throw invalid("notification", "Thông báo hoặc khóa chống trùng vượt quá độ dài cho phép.");
    if (input.dedupeKey !== undefined && !input.dedupeKey.trim()) throw invalid("dedupeKey", "Khóa chống trùng không được để trống.");
    this.invalidateAfterCommit(tx, input.userId);
    const requested = [...new Set(input.channels ?? CHANNELS)].filter((channel) => CHANNELS.includes(channel));
    const preferences = await tx.notificationPreference.findMany({ where: { userId: input.userId, channel: { in: requested } } });
    const enabled = new Map(preferences.map((item) => [item.channel, item.enabled]));
    const channels = requested.filter((channel) => (channel !== "EMAIL" || !input.emailEvent) && (channel !== "ZALO_ZNS" || this.znsEnabled) && enabled.get(channel) !== false);
    const queueEmail = async () => {
      if (input.emailEvent && requested.includes("EMAIL") && enabled.get("EMAIL") !== false) await queueEmailEvent(tx, input, input.emailEvent);
    };
    const now = new Date();
    const create = {
      id: randomUUID(), userId: input.userId, channel: "SYSTEM", type: input.type, title: input.title,
      body: input.body, refType: input.refType ?? null, refId: input.refId ?? null,
      dedupeKey: input.dedupeKey ?? null, createdAt: now,
      expiresAt: input.expiresAt ?? null,
      deliveries: { create: channels.map((channel) => ({ id: randomUUID(), channel, status: "PENDING", createdAt: now, updatedAt: now })) },
    };
    if (!input.dedupeKey) {
      const saved = await tx.notification.create({ data: create, include: { deliveries: true } });
      await queueEmail();
      await this.recordQueued(tx, saved);
      return saved;
    }
    // INSERT ON CONFLICT giải quyết đồng thời hai transaction cùng khóa mà không làm transaction thua cuộc bị lỗi unique
    // Chỉ transaction tạo bản ghi mới thêm delivery; lần gọi lại đọc bản cũ nên không đổi nội dung hoặc xếp hàng lần nữa
    const inserted = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO notifications (id, user_id, channel, type, title, body, ref_type, ref_id, is_read, dedupe_key, created_at, expires_at)
      VALUES (${create.id}::uuid, ${input.userId}::uuid, 'SYSTEM', ${input.type}, ${input.title}, ${input.body}, ${input.refType ?? null}, ${input.refId ?? null}::uuid, false, ${input.dedupeKey}, ${now}, ${input.expiresAt ?? null})
      ON CONFLICT (user_id, dedupe_key) DO NOTHING RETURNING id
    `;
    if (inserted.length) {
      await tx.notificationDelivery.createMany({ data: channels.map((channel) => ({ id: randomUUID(), notificationId: create.id, channel, status: "PENDING", createdAt: now, updatedAt: now })) });
      await queueEmail();
    }
    const saved = await tx.notification.findUniqueOrThrow({ where: { userId_dedupeKey: { userId: input.userId, dedupeKey: input.dedupeKey } }, include: { deliveries: true } });
    if (inserted.length) await this.recordQueued(tx, saved);
    return saved;
  }

  /** Ghi đúng một audit cho lần tạo hộp thư, dedupe retry không tạo dấu vết gửi giả
   * Tác giả hệ thống là null, chỉ lưu ID tham chiếu và kênh để tránh lộ nội dung hồ sơ
   */
  private recordQueued(tx: Prisma.TransactionClient, saved: NotificationWithDeliveries) {
    return this.audit.record({ actorId: null, action: "NOTIFICATION_QUEUED", entity: "Notification", entityId: saved.id, after: { userId: saved.userId, type: saved.type, refType: saved.refType, refId: saved.refId, channels: saved.deliveries.map((item) => item.channel) } }, tx);
  }

  /** Liệt kê đúng hộp thư của user hiện tại, chọn trường công khai và giữ thứ tự ổn định giữa các trang */
  async list(userId: string, query: NotificationQueryDto) {
    const where = { userId, channel: "SYSTEM", ...(query.isRead === undefined ? {} : { isRead: query.isRead === "true" }) };
    const [total, items] = await this.prisma.$transaction([
      this.prisma.notification.count({ where }),
      this.prisma.notification.findMany({ where, select: { id: true, type: true, title: true, body: true, refType: true, refId: true, isRead: true, createdAt: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    ]);
    return { items, page: query.page, pageSize: query.pageSize, total };
  }

  /** Đếm thông báo chưa đọc theo người dùng đã xác thực, không dùng userId từ URL */
  async unreadCount(userId: string) {
    const read = async () => ({ count: await this.prisma.notification.count({ where: { userId, channel: "SYSTEM", isRead: false } }) });
    return this.cache ? this.cache.remember(`bell:${userId}`, 15_000, read) : read();
  }

  private invalidateAfterCommit(tx: Prisma.TransactionClient, userId: string): void {
    if (this.cache) afterCommit(tx, `bell:${userId}`, () => this.cache!.invalidateBell(userId));
  }

  /** Đọc trạng thái delivery của thông báo thuộc chính user hiện tại
   * Chỉ trả mã lỗi chuẩn và thời điểm gửi, không trả endpoint, địa chỉ nhận hoặc payload nhà cung cấp
   */
  async deliveryStatus(userId: string, notificationId: string) {
    const notification = await this.prisma.notification.findFirst({ where: { id: notificationId, userId, channel: "SYSTEM" }, select: { id: true, deliveries: { select: { channel: true, status: true, reasonCode: true, lastError: true, attemptCount: true, sentAt: true }, orderBy: { channel: "asc" } } } });
    if (!notification) throw new NotFoundException({ code: "NOT_FOUND", message: "Không tìm thấy thông báo được yêu cầu.", details: [] });
    return { notificationId: notification.id, channels: notification.deliveries };
  }

  /** Đánh dấu thông báo thuộc chính user; 404 cho ID lạ và ID của người khác để tránh lộ sự tồn tại */
  async markRead(userId: string, notificationId: string) {
    const result = await this.prisma.notification.updateMany({ where: { id: notificationId, userId, channel: "SYSTEM" }, data: { isRead: true } });
    if (!result.count) throw new NotFoundException({ code: "NOT_FOUND", message: "Không tìm thấy thông báo được yêu cầu." });
    await this.cache?.invalidateBell(userId);
    return { isRead: true };
  }

  /** Chỉ cập nhật bản ghi chưa đọc để số lượng trả về phản ánh đúng số trạng thái đã đổi */
  async markAllRead(userId: string) {
    const result = await this.prisma.notification.updateMany({ where: { userId, channel: "SYSTEM", isRead: false }, data: { isRead: true } });
    await this.cache?.invalidateBell(userId);
    return { updated: result.count };
  }

  /** Hợp nhất giá trị mặc định với preference đã lưu; ZNS không thể hiện bật khi cả chế độ thật lẫn mô phỏng đều tắt */
  async getPreferences(userId: string) {
    const rows = await this.prisma.notificationPreference.findMany({ where: { userId, channel: { in: CHANNELS } } });
    const values = new Map(rows.map((row) => [row.channel, row.enabled]));
    const user = this.prisma.user?.findUnique
      ? await this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true } })
      : null;
    const zaloZnsMode = this.config.get<boolean>("ZALO_ZNS_ENABLED") === true ? "live" : this.znsMockEnabled ? "mock" : "disabled";
    return {
      SYSTEM: true, WEB_PUSH: values.get("WEB_PUSH") ?? true, EMAIL: values.get("EMAIL") ?? true,
      ZALO_ZNS: this.znsEnabled && (values.get("ZALO_ZNS") ?? true), zaloZnsAvailable: this.znsEnabled,
      zaloZnsMode,
      zaloPhoneConfigured: Boolean(normalizeZaloPhone(user?.phone)),
      webPushAvailable: this.config.get<boolean>("WEB_PUSH_ENABLED") === true,
      emailAvailable: this.config.get<boolean>("EMAIL_ENABLED") === true,
    };
  }

  /** Ghi từng trường có mặt bằng upsert, không cho yêu cầu bật ZNS khi doanh nghiệp chưa kích hoạt
   * Ghi transaction để không có cập nhật một nửa khi nhiều kênh được sửa cùng lúc
   */
  async setPreferences(userId: string, body: NotificationPreferencesDto) {
    if (body.ZALO_ZNS === true && !this.znsEnabled) throw invalid("ZALO_ZNS", "Kênh Zalo ZNS chưa được kích hoạt.");
    const entries = CHANNELS.filter((channel) => body[channel] !== undefined).map((channel) => [channel, body[channel]!] as const);
    await this.prisma.$transaction(async (tx) => {
      for (const [channel, enabled] of entries) await tx.notificationPreference.upsert({ where: { userId_channel: { userId, channel } }, create: { userId, channel, enabled, updatedAt: new Date() }, update: { enabled, updatedAt: new Date() } });
    });
    return this.getPreferences(userId);
  }

  /** Tạo thông báo kiểm tra cho người đăng nhập; chọn một kênh để không vô ý xếp hàng ở kênh khác
   * SYSTEM chỉ kiểm hộp thư, còn các kênh ngoài được worker nhận sau commit; Zalo ZNS mô phỏng xử lý tức thì không gọi mạng
   */
  async test(userId: string, channel: "SYSTEM" | Channel) {
    const preferences = await this.getPreferences(userId);
    if ((channel === "WEB_PUSH" && !preferences.webPushAvailable) || (channel === "EMAIL" && !preferences.emailAvailable) || (channel === "ZALO_ZNS" && !preferences.zaloZnsAvailable)) throw invalid("channel", "Kênh thông báo này chưa được kích hoạt trên máy chủ.");
    if (channel !== "SYSTEM" && !preferences[channel]) throw invalid("channel", "Kênh thông báo này chưa được bật.");
    const notification = await this.prisma.$transaction((tx) => this.notifyUser(tx, { userId, type: "TEST", title: "Thông báo kiểm tra", body: "Đây là thông báo kiểm tra từ hệ thống.", channels: channel === "SYSTEM" ? [] : [channel] }));
    if (channel === "ZALO_ZNS" && this.znsMockEnabled) {
      try { await this.dispatchPendingMockZns(5); } catch { /* worker nền sẽ xử lý lại nếu đang bận */ }
    }
    return { notificationId: notification.id, queuedChannels: notification.deliveries.map((item) => item.channel) };
  }

  /** Xem hộp thư mô phỏng Zalo OA / ZNS chứa các tin ZNS thật đã xếp hàng và xử lý ở chế độ demo.
   * Tài khoản UNIT chỉ xem tin gửi cho chính mình; ADMIN có thể xem thêm toàn hệ thống (scope=all) để trình diễn.
   */
  async listZaloDemoMessages(currentUser: CurrentUser, query: ZaloDemoQueryDto) {
    const mode = this.config.get<boolean>("ZALO_ZNS_ENABLED") === true ? "live" : this.znsMockEnabled ? "mock" : "disabled";
    if (!this.znsMockEnabled) {
      return { enabled: false, mode, oaName: ZALO_ZNS_DEMO_OA_NAME, hasPhone: false, recipientPhone: null, scope: "mine" as const, items: [], page: query.page, pageSize: query.pageSize, total: 0 };
    }
    const scope = query.scope ?? "mine";
    if (scope === "all" && currentUser.role !== "ADMIN") {
      throw new ForbiddenException({ statusCode: 403, code: "FORBIDDEN", message: "Chỉ quản trị viên mới được xem toàn bộ tin Zalo ZNS mô phỏng của hệ thống.", details: [] });
    }
    try { await this.dispatchPendingMockZns(20); } catch { /* bỏ qua nếu worker khác đang giữ khóa */ }
    const selfUser = await this.prisma.user.findUnique({ where: { id: currentUser.id }, select: { phone: true } });
    const where = {
      channel: "ZALO_ZNS",
      ...(scope === "all" ? {} : { notification: { userId: currentUser.id } }),
    };
    const [total, deliveries] = await this.prisma.$transaction([
      this.prisma.notificationDelivery.count({ where }),
      this.prisma.notificationDelivery.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          id: true, notificationId: true, status: true, reasonCode: true, lastError: true, attemptCount: true,
          providerMessageId: true, sentAt: true, createdAt: true,
          notification: {
            select: {
              id: true, type: true, title: true, body: true, refType: true, refId: true, createdAt: true,
              user: { select: { id: true, username: true, fullName: true, phone: true, role: true, unit: { select: { code: true, name: true } } } },
            },
          },
        },
      }),
    ]);
    const items = deliveries.map((delivery) => {
      const template = resolveZaloDemoTemplate(delivery.notification.type);
      const user = delivery.notification.user;
      return {
        deliveryId: delivery.id,
        notificationId: delivery.notificationId,
        type: delivery.notification.type,
        templateId: template.templateId,
        templateName: template.templateName,
        title: delivery.notification.title,
        body: delivery.notification.body,
        status: delivery.status,
        reasonCode: delivery.reasonCode,
        lastError: delivery.lastError,
        attemptCount: delivery.attemptCount,
        providerMessageId: delivery.providerMessageId,
        sentAt: delivery.sentAt,
        createdAt: delivery.createdAt,
        refType: delivery.notification.refType,
        refId: delivery.notification.refId,
        recipient: {
          fullName: user.fullName,
          username: user.username,
          role: user.role,
          unitCode: user.unit?.code ?? null,
          unitName: user.unit?.name ?? null,
          phone: user.phone ?? null,
          zaloPhoneNormalized: normalizeZaloPhone(user.phone),
        },
      };
    });
    return {
      enabled: true,
      mode,
      oaName: ZALO_ZNS_DEMO_OA_NAME,
      hasPhone: Boolean(normalizeZaloPhone(selfUser?.phone)),
      recipientPhone: selfUser?.phone ?? null,
      scope,
      items,
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  /** Chỉ claim delivery ZALO_ZNS đang chờ ở chế độ mô phỏng để không chạm vào hàng đợi Email/Web Push. */
  private async claimOneMockZns(): Promise<Claimed | null> {
    if (!this.znsMockEnabled) return null;
    const token = randomUUID();
    const rows = await this.prisma.$transaction((tx) => tx.$queryRaw<Claimed[]>`
      UPDATE notification_deliveries AS d SET
        claimed_at = clock_timestamp(), lease_until = clock_timestamp() + interval '30 seconds',
        claim_token = ${token}::uuid, updated_at = clock_timestamp()
      WHERE d.id = (
        SELECT item.id FROM notification_deliveries item JOIN notifications notice ON notice.id = item.notification_id
        WHERE item.channel = 'ZALO_ZNS' AND item.status = 'PENDING'
          AND (item.next_attempt_at IS NULL OR item.next_attempt_at <= clock_timestamp())
          AND (item.lease_until IS NULL OR item.lease_until <= clock_timestamp())
        ORDER BY item.next_attempt_at NULLS FIRST, item.created_at, item.id
        FOR UPDATE OF notice, item SKIP LOCKED LIMIT 1
      ) RETURNING d.id, d.claim_token
    `);
    return rows[0] ?? null;
  }

  async dispatchPendingMockZns(limit = 20): Promise<number> {
    if (!this.znsMockEnabled) return 0;
    try { await this.flushOutbox(10); } catch { /* giữ ổn định nếu worker khác đang flush */ }
    let processed = 0;
    while (processed < limit) {
      const claim = await this.claimOneMockZns();
      if (!claim) break;
      await this.processClaim(claim);
      processed += 1;
    }
    return processed;
  }

  /** Nhận một việc bằng khóa hàng PostgreSQL để hai worker không cùng lấy một delivery
   * Lease hết hạn được nhận lại khi worker cũ dừng; claimToken mới vô hiệu hóa kết quả đến muộn của worker cũ
   */
  async claimOne(): Promise<Claimed | null> {
    const token = randomUUID();
    const rows = await this.prisma.$transaction((tx) => tx.$queryRaw<Claimed[]>`
      UPDATE notification_deliveries AS d SET
        claimed_at = clock_timestamp(), lease_until = clock_timestamp() + interval '30 seconds',
        claim_token = ${token}::uuid, updated_at = clock_timestamp()
      WHERE d.id = (
        SELECT item.id FROM notification_deliveries item JOIN notifications notice ON notice.id = item.notification_id
        WHERE item.status = 'PENDING' AND (item.next_attempt_at IS NULL OR item.next_attempt_at <= clock_timestamp())
          AND (item.lease_until IS NULL OR item.lease_until <= clock_timestamp())
        ORDER BY item.next_attempt_at NULLS FIRST, item.created_at, item.id
        FOR UPDATE OF notice, item SKIP LOCKED LIMIT 1
      ) RETURNING d.id, d.claim_token
    `);
    return rows[0] ?? null;
  }

  /** Gửi một delivery đã claim, chỉ dùng provider được đăng ký cho kênh tương ứng
   * Ngoại lệ provider được thay bằng thông báo tiếng Việt cố định để không lộ lỗi ngoài vào DB hoặc API
   */
  async processClaim(claim: Claimed): Promise<void> {
    const delivery = await this.prisma.notificationDelivery.findUnique({ where: { id: claim.id }, include: { notification: true } });
    if (!delivery || delivery.claimToken !== claim.claim_token || delivery.status !== "PENDING") return;
    if (delivery.channel === "EMAIL" && ["SUPPLEMENT_EXPIRED", "EVALUATION_SUBMITTED", "SUPPLEMENT_SUBMITTED"].includes(delivery.notification.type)) {
      await this.foldLegacyEmail(claim);
      return;
    }
    const provider = this.providers.find((item) => item.channel === delivery.channel);
    let result: NotificationSendResult;
    const disabled = (delivery.channel === "EMAIL" && this.config.get<boolean>("EMAIL_ENABLED") === false)
      || (delivery.channel === "WEB_PUSH" && this.config.get<boolean>("WEB_PUSH_ENABLED") === false);
    if (delivery.channel === "EMAIL" && delivery.notification.type === "EVALUATION_AUTO_LOCKED") {
      result = { kind: "skip", reasonCode: "BATCHED_NOTIFICATION", message: "Sự kiện khóa hạn được thông báo chung theo kỳ." };
    } else if (!provider || disabled || (delivery.channel === "ZALO_ZNS" && !this.znsEnabled)) {
      result = { kind: "skip", reasonCode: "PROVIDER_NOT_READY", message: "Kênh gửi chưa được cấu hình." };
    } else {
      try {
        const hasRecipient = await provider.resolveRecipient(delivery.notification.userId);
        // Kiểm giờ DB sau khi tìm người nhận để không khởi đầu gửi tin quá hạn sau lúc chờ provider
        // Không thể kiểm soát thời điểm nhà cung cấp giao tin đã nhận trước deadline
        const notice = delivery.notification;
        let obsolete = false;
        // Không gửi nhắc khi hồ sơ đã nộp hoặc lịch đã đổi trong lúc delivery chờ retry
        // Snapshot deadline trên thông báo phải khớp hạn hiện tại, kể cả khi vẫn chưa quá hạn cũ
        if ((notice.type === "SELF_EVAL_REMINDER" || notice.type === "SUPPLEMENT_REMINDER") && notice.refId) {
          const evaluation = await this.prisma.evaluation.findUnique({ where: { id: notice.refId }, include: { period: true } });
          const deadline = notice.type === "SELF_EVAL_REMINDER" ? evaluation?.period.selfEvalDeadline : evaluation?.supplementDeadline;
          obsolete = !evaluation || evaluation.status !== (notice.type === "SELF_EVAL_REMINDER" ? "DRAFT" : "SUPPLEMENT_REQUESTED") || !deadline || deadline.getTime() !== notice.expiresAt?.getTime();
        }
        if (notice.type === "PERIOD_PHASE_CHANGED" && notice.expiresAt && notice.refId) {
          const period = await this.prisma.evaluationPeriod.findUnique({ where: { id: notice.refId } });
          obsolete = !period || period.phase !== "SELF_EVAL" || period.selfEvalDeadline?.getTime() !== notice.expiresAt.getTime();
        }
        const [clock] = await this.prisma.$queryRaw<{ now: Date }[]>`SELECT statement_timestamp() AT TIME ZONE 'UTC' AS now`;
        result = obsolete || (notice.expiresAt && clock!.now >= notice.expiresAt)
          ? { kind: "skip", reasonCode: "EXPIRED", message: "Thông báo đã hết thời hạn gửi." }
          : hasRecipient
            ? await provider.send({ userId: delivery.notification.userId, notificationId: delivery.notificationId, title: delivery.notification.title, body: delivery.notification.type === "EMAIL_EVENT_SUMMARY" ? emailEventBody(delivery.notification.body) : delivery.notification.body, refType: delivery.notification.refType, refId: delivery.notification.refId, expiresAt: delivery.notification.expiresAt })
            : { kind: "skip", reasonCode: "RECIPIENT_MISSING", message: "Người nhận chưa có địa chỉ hoặc thiết bị phù hợp." };
      } catch {
        result = { kind: "retry", reasonCode: "PROVIDER_ERROR", message: "Không thể gửi thông báo qua kênh này, hệ thống sẽ thử lại." };
      }
    }
    await this.finishClaim(claim, delivery.attemptCount, result);
  }

  /** Gom delivery của phiên bản cũ rồi kết thúc nó trong cùng transaction.
   * Khóa theo claim trước khi cộng vào bản tổng hợp, nên crash/retry không cộng trùng.
   */
  private async foldLegacyEmail(claim: Claimed): Promise<void> {
    await this.prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM notification_deliveries
        WHERE id = ${claim.id}::uuid AND claim_token = ${claim.claim_token}::uuid AND status = 'PENDING' FOR UPDATE`;
      if (!rows.length) return;
      const delivery = await tx.notificationDelivery.findUniqueOrThrow({ where: { id: claim.id }, include: { notification: true } });
      const notice = delivery.notification;
      const evaluation = notice.refId ? await tx.evaluation.findUnique({ where: { id: notice.refId }, include: { period: true } }) : null;
      const preference = await tx.notificationPreference.findUnique({ where: { userId_channel: { userId: notice.userId, channel: "EMAIL" } } });
      const expired = notice.type === "SUPPLEMENT_EXPIRED";
      if (evaluation && (!expired || evaluation.supplementDeadline) && preference?.enabled !== false) {
        await queueEmailEvent(tx, { userId: notice.userId, title: notice.title, body: notice.body }, {
          key: `${notice.type}:${evaluation.periodId}${expired ? `:${evaluation.supplementDeadline!.toISOString()}` : ""}`,
          repeatable: !expired, title: `Tổng hợp ${notice.title.toLowerCase()} — ${evaluation.period.name}`, refType: "EVALUATION_PERIOD", refId: evaluation.periodId,
        });
      }
      await tx.notificationDelivery.update({ where: { id: claim.id }, data: { status: "SKIPPED", reasonCode: "BATCHED_NOTIFICATION",
        lastError: "Sự kiện được tổng hợp trong một thông báo chung.", attemptCount: { increment: 1 },
        claimedAt: null, leaseUntil: null, claimToken: null, nextAttemptAt: null, updatedAt: new Date() } });
      await this.audit.record({ actorId: null, action: "NOTIFICATION_DELIVERY", entity: "NotificationDelivery", entityId: claim.id,
        after: { status: "SKIPPED", reasonCode: "BATCHED_NOTIFICATION" } }, tx);
    });
  }

  /** Hoàn tất có điều kiện theo token để worker cũ không ghi đè kết quả sau khi lease bị nhận lại
   * Lỗi tạm thử tối đa năm lần với backoff lũy thừa; lỗi vĩnh viễn được đánh dấu SKIPPED
   * Cập nhật delivery và audit cùng giao dịch, chỉ token thắng mới ghi dấu vết không có raw provider
   */
  async finishClaim(claim: Claimed, previousAttempts: number, result: NotificationSendResult): Promise<boolean> {
    const attempts = previousAttempts + 1;
    const retry = result.kind === "retry" && attempts < MAX_ATTEMPTS;
    const status = result.kind === "sent" ? "SENT" : result.kind === "skip" ? "SKIPPED" : retry ? "PENDING" : "FAILED";
    // Chỉ lưu câu cố định theo mã đã cho phép để provider không thể đẩy raw SQL, địa chỉ hoặc token vào DB
    const safeMessages: Record<string, string> = {
      PROVIDER_NOT_READY: "Kênh gửi chưa được cấu hình.",
      PROVIDER_AUTH_FAILED: "Dịch vụ email chưa cấp quyền cho máy chủ; cần kiểm tra quyền triển khai và khóa xác thực.",
      RECIPIENT_MISSING: "Người nhận chưa có địa chỉ hoặc thiết bị phù hợp.",
      PROVIDER_ERROR: "Không thể gửi thông báo qua kênh này.",
      RATE_LIMIT: "Kênh gửi đang giới hạn lượt gửi, hệ thống sẽ thử lại.",
      TEMPORARY_FAILURE: "Kênh gửi tạm thời gián đoạn, hệ thống sẽ thử lại.",
      PERMANENT_FAILURE: "Không thể gửi thông báo qua kênh này.",
      EXPIRED: "Thông báo đã hết thời hạn gửi.",
      BATCHED_NOTIFICATION: "Sự kiện được tổng hợp trong một thông báo chung.",
    };
    const reasonCode = result.kind === "sent" ? null : result.reasonCode in safeMessages ? result.reasonCode : "PROVIDER_ERROR";
    const message = reasonCode ? safeMessages[reasonCode] : null;
    const nextAttemptAt = retry ? new Date(Date.now() + Math.min(60 * 60, 30 * 2 ** (attempts - 1)) * 1000) : null;
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.notificationDelivery.updateMany({ where: { id: claim.id, claimToken: claim.claim_token, status: "PENDING" }, data: { status, attemptCount: attempts, nextAttemptAt, claimedAt: null, leaseUntil: null, claimToken: null, reasonCode, lastError: message, providerMessageId: result.kind === "sent" ? result.providerMessageId?.slice(0, 255) ?? null : null, sentAt: result.kind === "sent" ? new Date() : null, updatedAt: new Date() } });
      if (updated.count === 1) await this.audit.record({ actorId: null, action: "NOTIFICATION_DELIVERY", entity: "NotificationDelivery", entityId: claim.id, after: { status, attemptCount: attempts, reasonCode } }, tx);
      return updated.count === 1;
    });
  }

  /** Rút tối đa một lô nhỏ mỗi nhịp để worker không giữ việc quá lâu trong RAM
   * processing chỉ chống lặp trong tiến trình; đồng bộ đa tiến trình do SKIP LOCKED và claimToken đảm nhận
   */
  async dispatchPending(limit = 1000): Promise<number> {
    if (this.processing) return 0;
    this.processing = true;
    try {
      // Một lỗi fanout không được làm tê liệt các delivery đã được xếp hàng trước đó.
      try { await this.flushOutbox(); }
      catch { this.logger.error("Không thể xử lý hàng đợi tạo thông báo; tiếp tục xử lý các thông báo đã xếp hàng"); }
      return await drainQueue({ concurrency: this.config.get<number>("NOTIFICATION_WORKER_CONCURRENCY") ?? 5,
        budgetMs: this.config.get<number>("WORKER_BUDGET_MS") ?? 4000, limit,
        claim: () => this.claimOne(), process: (claim) => this.processClaim(claim),
        onError: () => this.logger.error("Không thể xử lý một lượt gửi thông báo, hệ thống sẽ thử lại"),
      });
    } finally { this.processing = false; }
  }

  /** Bật chế độ Zalo ZNS mô phỏng khi ZALO_ZNS_MODE=mock và ZALO_ZNS_ENABLED=false. */
  private get znsMockEnabled(): boolean {
    return this.config.get<string>("ZALO_ZNS_MODE") === "mock"
      && this.config.get<boolean>("ZALO_ZNS_ENABLED") !== true;
  }

  /** Đọc cờ ZNS mỗi lần để API và worker cùng dùng chính sách (thật hoặc mô phỏng). */
  private get znsEnabled(): boolean {
    return this.config.get<boolean>("ZALO_ZNS_ENABLED") === true || this.znsMockEnabled;
  }
}
