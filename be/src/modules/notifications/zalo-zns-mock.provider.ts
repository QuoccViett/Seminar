import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../../prisma/prisma.service.js";
import type { NotificationProvider, NotificationSendRequest, NotificationSendResult } from "./notification-provider.js";

export const ZALO_ZNS_DEMO_OA_NAME = "Ban Thanh niên CATP · Zalo OA (Mô phỏng)";

export interface ZaloZnsTemplateMeta {
  templateId: string;
  templateName: string;
}

export const ZALO_ZNS_DEMO_TEMPLATES: Record<string, ZaloZnsTemplateMeta> = {
  PERIOD_PUBLISHED: { templateId: "zns_tpl_period_publish", templateName: "Công bố kỳ đánh giá" },
  PERIOD_PHASE_CHANGED: { templateId: "zns_tpl_period_phase", templateName: "Chuyển giai đoạn kỳ" },
  PERIOD_SCHEDULE_UPDATED: { templateId: "zns_tpl_period_schedule", templateName: "Cập nhật lịch thi đua" },
  SELF_EVAL_REMINDER: { templateId: "zns_tpl_self_eval_remind", templateName: "Nhắc hạn tự chấm điểm" },
  SUPPLEMENT_REMINDER: { templateId: "zns_tpl_supplement_remind", templateName: "Nhắc hạn nộp bổ sung" },
  EVALUATION_STATUS_CHANGED: { templateId: "zns_tpl_eval_status", templateName: "Cập nhật trạng thái hồ sơ" },
  EVALUATION_FEEDBACK: { templateId: "zns_tpl_eval_feedback", templateName: "Trao đổi / yêu cầu bổ sung" },
  EVALUATION_FINALIZED: { templateId: "zns_tpl_eval_finalized", templateName: "Thông báo chốt kết quả" },
  EVALUATION_SUBMITTED: { templateId: "zns_tpl_eval_submitted", templateName: "Đơn vị đã nộp hồ sơ" },
  SUPPLEMENT_SUBMITTED: { templateId: "zns_tpl_supplement_submitted", templateName: "Đơn vị đã nộp bổ sung" },
  SUPPLEMENT_EXPIRED: { templateId: "zns_tpl_supplement_expired", templateName: "Hết hạn bổ sung hồ sơ" },
  TEST: { templateId: "zns_tpl_test_demo", templateName: "Tin kiểm tra Zalo ZNS" },
};

/** Ánh xạ loại sự kiện nghiệp vụ sang mẫu ZNS mô phỏng tương ứng với ZALO_TEMPLATE_MAP khi triển khai thật. */
export function resolveZaloDemoTemplate(type: string): ZaloZnsTemplateMeta {
  return ZALO_ZNS_DEMO_TEMPLATES[type] ?? { templateId: "zns_tpl_general", templateName: "Thông báo hệ thống" };
}

/** Chuẩn hóa số điện thoại về định dạng 84xxxxxxxxx theo chuẩn API Zalo ZNS, trả null nếu chưa có hoặc sai định dạng. */
export function normalizeZaloPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d+]/g, "").trim();
  if (!digits) return null;
  const stripped = digits.startsWith("+") ? digits.slice(1) : digits;
  if (/^0+$/.test(stripped)) return null;
  if (/^\d{10}$/.test(stripped)) return stripped.startsWith("0") ? `84${stripped.slice(1)}` : stripped;
  if (/^84\d{9}$/.test(stripped)) return stripped;
  return null;
}

/** Provider mô phỏng Zalo ZNS cho môi trường demo (ZALO_ZNS_MODE=mock, ZALO_ZNS_ENABLED=false).
 * Đi qua đúng hàng đợi NotificationDelivery và AuditLog như kênh thật nhưng không gọi API ngoài.
 * Khi doanh nghiệp đăng ký Zalo OA thật, tắt ZALO_ZNS_MODE=disabled và thay bằng ZNS HTTP provider với ZALO_ZNS_ENABLED=true.
 */
@Injectable()
export class ZaloZnsMockNotificationProvider implements NotificationProvider {
  readonly channel = "ZALO_ZNS" as const;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  isMockEnabled(): boolean {
    return this.config.get<string>("ZALO_ZNS_MODE") === "mock"
      && this.config.get<boolean>("ZALO_ZNS_ENABLED") !== true;
  }

  async resolveRecipient(userId: string): Promise<boolean> {
    if (!this.isMockEnabled()) return false;
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true, isActive: true } });
    return Boolean(user?.isActive && normalizeZaloPhone(user.phone));
  }

  async send(request: NotificationSendRequest): Promise<NotificationSendResult> {
    if (!this.isMockEnabled()) {
      return { kind: "skip", reasonCode: "PROVIDER_NOT_READY", message: "Kênh Zalo ZNS chưa được cấu hình." };
    }
    const user = await this.prisma.user.findUnique({ where: { id: request.userId }, select: { phone: true, isActive: true } });
    if (!user?.isActive || !normalizeZaloPhone(user.phone)) {
      return { kind: "skip", reasonCode: "RECIPIENT_MISSING", message: "Người nhận chưa có số điện thoại hợp lệ cho Zalo ZNS." };
    }
    if (request.expiresAt && Date.now() >= request.expiresAt.getTime()) {
      return { kind: "skip", reasonCode: "EXPIRED", message: "Thông báo đã hết thời hạn gửi." };
    }
    const providerMessageId = `zns-mock-${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    return { kind: "sent", providerMessageId };
  }
}
