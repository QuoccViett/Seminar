import { randomUUID } from "node:crypto";
import { BadRequestException, Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import type { Evaluation, EvaluationPeriod, Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../../prisma/prisma.service.js";
import { RuntimeCache } from "../../common/services/runtime-cache.service.js";
import { afterCommit } from "../../prisma/commit-effects.js";
import { ERROR_CODES } from "../../common/constants/error-codes.js";
import { AuditService } from "../../common/services/audit.service.js";
import { ClockService } from "../../common/services/clock.service.js";
import { DeadlineCalculator } from "../../common/services/deadline-calculator.js";
import { lockPeriod } from "../../common/services/period-lock.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { PHASE_TARGETS, type PhaseTarget } from "./dto/transition-phase.dto.js";
import { captureSupplementBaseline } from "../evaluations/review-policy.js";
import { periodLabel } from "../../common/utils/period-label.util.js";
import { EvaluationStateService } from "../evaluations/evaluation-state.service.js";

const PHASE_LABELS: Record<string, string> = {
  SETUP: "Thiết lập", SELF_EVAL: "Tự chấm", FIRST_REVIEW: "Thẩm định lần đầu",
  SUPPLEMENT: "Bổ sung", FINAL_REVIEW: "Thẩm định cuối", CLOSED: "Đã đóng",
};

/** Quản lý đồ thị giai đoạn và lịch bổ sung thuộc cấu hình VC08
 * Các consumer về điểm, job và thẩm định phải lấy khóa kỳ trước khóa hồ sơ theo cùng thứ tự
 * Dịch vụ không nhập điểm hoặc chốt kết quả thay nghiệp vụ VC09–VC12
 */
@Injectable()
export class PeriodWorkflowService {
  /** Nhận các dependency chung qua DI, không tự mở kết nối hoặc tạo bản ghi lúc khởi tạo
   * Prisma giữ transaction, clock cấp giờ, helper tính lịch còn audit/thông báo ghi cùng kết nối
   */
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ClockService) private readonly clock: ClockService,
    @Inject(DeadlineCalculator) private readonly deadlines: DeadlineCalculator,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(EvaluationStateService) private readonly evaluationState: EvaluationStateService,
    @Optional() @Inject(RuntimeCache) private readonly cache?: RuntimeCache,
  ) {}

  /** Tính danh sách lệnh khả dụng từ snapshot DB và giờ server cho giao diện Admin
   * periodId là UUID đã được controller kiểm tra, kết quả không phải giấy phép ghi
   * POST luôn khóa và kiểm lại để chống thay đổi điều kiện sau khi mở hộp xác nhận
   */
  async options(periodId: string) {
    const period = await this.prisma.evaluationPeriod.findUnique({ where: { id: periodId }, include: { evaluations: { include: { unit: true, criterionScores: { where: { needsSupplement: true }, include: { criterion: { select: { code: true, name: true } } } } } } } });
    if (!period) throw this.notFound();
    const now = this.clock.now();
    return {
      periodId, phase: period.phase, serverTime: now.toISOString(), supplementHours: period.supplementHours,
      pendingSupplements: period.evaluations.filter((item) => this.pending(item)).map((item) => ({
        evaluationId: item.id, unitName: item.unit.name, criteria: item.criterionScores.map((score) => ({ criterionId: score.criterionId, code: score.criterion.code, name: score.criterion.name, note: score.supplementNote })),
      })),
      options: PHASE_TARGETS.map((phase) => {
        const reason = this.rejection(period, period.evaluations, phase, now);
        return { phase, allowed: reason === null, message: reason ?? `Có thể chuyển sang ${PHASE_LABELS[phase]}` };
      }),
    };
  }

  /** Chuyển giai đoạn sau khi lấy khóa kỳ rồi khóa các hồ sơ theo thứ tự cố định
   * target là đích trong allowlist, actorId là Admin thật hoặc null khi job gọi lại
   * Giờ được đọc sau khi chờ khóa để request tới trước hạn không giữ quyền qua hạn
   * Mọi thay đổi giai đoạn, khóa hồ sơ, history, audit và hộp thư commit cùng nhau
   * Lệnh lặp hoặc chuyển lùi bị từ chối, vì vậy không tạo dấu vết hoặc thông báo trùng
   */
  async transition(periodId: string, target: PhaseTarget, actorId: string | null, supplementStartAt?: string, supplementDeadline?: string) {
    return this.prisma.$transaction((tx) => this.transitionInTransaction(tx, periodId, target, actorId, supplementStartAt, supplementDeadline), { timeout: 30_000, maxWait: 10_000 });
  }

  /** Dùng chung đồ thị chuyển phase trong transaction của yêu cầu bổ sung hoặc endpoint chuyên dụng
   * Caller giữ cùng kết nối và thứ tự khóa kỳ trước hồ sơ, không mở transaction lồng nhau
   * Trạng thái, history và outbox commit hoặc rollback cùng nghiệp vụ gọi, giờ lấy từ DB sau khóa
   */
  async transitionInTransaction(tx: Prisma.TransactionClient, periodId: string, target: PhaseTarget, actorId: string | null, supplementStartAt?: string, supplementDeadline?: string) {
      if (this.cache) {
        afterCommit(tx, `period:${periodId}`, () => this.cache!.invalidatePeriod(periodId));
        afterCommit(tx, "dashboard", () => this.cache!.invalidateBusiness());
      }
      await lockPeriod(tx, periodId);
      const period = await tx.evaluationPeriod.findUnique({ where: { id: periodId } });
      if (!period) throw this.notFound();
      // Khóa cùng connection trước khi đọc để không chạy song song với lưu/nộp/chốt hồ sơ
      await tx.$queryRaw`SELECT id FROM evaluations WHERE period_id = ${periodId}::uuid ORDER BY id FOR UPDATE`;
      const evaluations = await tx.evaluation.findMany({ where: { periodId }, orderBy: { id: "asc" }, include: { criterionScores: { where: { needsSupplement: true }, include: { evidences: true, criterion: { select: { code: true, name: true } } } } } });
      const now = await this.evaluationState.databaseNow(tx);
      const reason = this.rejection(period, evaluations, target, now);
      if (reason) throw new BadRequestException({ code: ERROR_CODES.BUSINESS_RULE_VIOLATION, message: reason });

      if (target === "SUPPLEMENT") {
        if (!actorId) throw new BadRequestException({ code: ERROR_CODES.BUSINESS_RULE_VIOLATION, message: "Quản trị viên cần xác nhận mở bổ sung" });
        const { start, deadline } = this.schedule(supplementStartAt, supplementDeadline, now);
        const pending = evaluations.filter((item) => this.pending(item));
        if (pending.some((item) => item.criterionScores.some((score) => !score.supplementNote?.trim()))) throw new BadRequestException({ code: ERROR_CODES.BUSINESS_RULE_VIOLATION, message: "Mỗi tiêu chí chờ mở phải có hướng dẫn bổ sung" });
        for (const item of pending) {
          for (const score of item.criterionScores) await tx.criterionScore.update({ where: { id: score.id }, data: { supplementBaseline: captureSupplementBaseline(score, now), supplementedAt: null, updatedAt: now } });
          await tx.evaluation.update({ where: { id: item.id }, data: { status: "SUPPLEMENT_REQUESTED", supplementRequestedAt: now, supplementStartAt: start, supplementDeadline: deadline, updatedAt: now } });
          await tx.statusHistory.create({ data: { id: randomUUID(), evaluationId: item.id, actorId, fromStatus: item.status, toStatus: "SUPPLEMENT_REQUESTED", comment: "Mở bổ sung theo lịch chung của kỳ", createdAt: now } });
          await tx.evaluationFeedback.create({ data: { id: randomUUID(), evaluationId: item.id, authorId: actorId, type: "SUPPLEMENT_REQUEST", content: item.criterionScores.map((score) => `Mã ${score.criterion.code} - ${score.supplementNote}`).join("\n"), createdAt: now } });
          await this.audit.record({ actorId, action: "SUPPLEMENT_REQUEST", entity: "Evaluation", entityId: item.id, after: { status: "SUPPLEMENT_REQUESTED", supplementStartAt: start.toISOString(), supplementDeadline: deadline.toISOString() } }, tx);
          const recipients = await tx.user.findMany({ where: { role: "UNIT", unitId: item.unitId, isActive: true }, select: { id: true } });
          const format = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" });
          for (const user of recipients) await this.notifications.notifyUser(tx, { userId: user.id, type: "SUPPLEMENT_REQUESTED", title: "Yêu cầu bổ sung hồ sơ", body: `${periodLabel(period.name)} mở bổ sung từ ${format.format(start)} đến trước ${format.format(deadline)} theo giờ Việt Nam`, dedupeKey: `SUPPLEMENT_REQUESTED:${item.id}`, refType: "EVALUATION", refId: item.id });
        }
      }

      // Các chuyển trạng thái theo hạn chỉ chạy sau khi đích đã hợp lệ để lệnh sai không ghi dở dang
      if (target === "FIRST_REVIEW" || target === "FINAL_REVIEW") {
        await this.evaluationState.reconcileExpiredMany(tx, evaluations.filter((item) => target === "FIRST_REVIEW" ? item.status === "DRAFT" : item.status === "SUPPLEMENT_REQUESTED"), period, now);
      }
      const after = await tx.evaluationPeriod.update({
        where: { id: periodId }, data: { phase: target, updatedAt: now, ...(target === "CLOSED" ? { finalizedAt: now } : {}) },
      });
      await this.audit.record({ actorId, action: "TRANSITION_PHASE", entity: "EvaluationPeriod", entityId: periodId,
        before: { phase: period.phase, finalizedAt: period.finalizedAt?.toISOString() ?? null },
        after: { phase: target, finalizedAt: after.finalizedAt?.toISOString() ?? null },
      }, tx);
      const recipients = await tx.user.findMany({
        where: { isActive: true, OR: [{ role: "ADMIN" }, { role: "UNIT", unitId: { in: evaluations.map((item) => item.unitId) } }] },
        select: { id: true },
      });
      await this.notifications.enqueueMany(tx, recipients.map((user) => ({
          userId: user.id, type: "PERIOD_PHASE_CHANGED", title: "Kỳ đánh giá đã chuyển giai đoạn",
          body: `${periodLabel(period.name)} chuyển sang ${PHASE_LABELS[target]}`,
          dedupeKey: `PERIOD_PHASE_CHANGED:${periodId}:${target}`, refType: "EVALUATION_PERIOD", refId: periodId, channels: [],
      })));
      return target === "SUPPLEMENT" ? { ...after, supplementStartAt: new Date(supplementStartAt!), supplementDeadline: new Date(supplementDeadline!) } : after;
  }

  private schedule(open: string | undefined, close: string | undefined, now: Date) {
    const start = new Date(open ?? "");
    const deadline = this.deadlines.supplementDeadline(start, new Date(close ?? ""));
    if (start < now) throw new BadRequestException({ code: ERROR_CODES.BUSINESS_RULE_VIOLATION, message: "Giờ mở bổ sung đã ở quá khứ, vui lòng chọn lại lịch chung" });
    return { start, deadline };
  }

  /** Kiểm và trả snapshot hai mốc tự chọn; quyền ghi được kiểm lại với giờ DB khi gửi */
  previewSupplement(start: string, end: string) {
    const { start: supplementStartAt, deadline } = this.schedule(start, end, this.clock.now());
    const format = (value: Date) => new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short", hourCycle: "h23" }).format(value);
    return {
      supplementStartAt: supplementStartAt.toISOString(), supplementDeadline: deadline.toISOString(),
      serverTime: this.clock.now().toISOString(), policy: "ADMIN_DEFINED",
      displayUntil: `kết thúc lúc ${format(deadline)}`,
      notice: "Lịch do Admin chọn; khóa đúng thời hạn kết thúc (giờ Việt Nam)",
    };
  }

  /** Trả lý do từ chối hoặc null nếu một cạnh đồ thị thỏa toàn bộ điều kiện
   * period/evaluations là snapshot sau khóa khi ghi hoặc snapshot tham khảo khi GET
   * Yêu cầu bổ sung hết hạn được coi là sẵn sàng chuyển cuối và sẽ reconcile lúc ghi
   * Không cho kỳ CLOSED hoặc kỳ review quay lại tự chấm dù lịch bị thay đổi ngoài API
   */
  private rejection(period: EvaluationPeriod, evaluations: (Evaluation & { criterionScores?: { needsSupplement: boolean }[] })[], target: PhaseTarget, now: Date): string | null {
    if (!period.publishedAt) return "Kỳ đánh giá chưa được công bố";
    const edges: Record<string, readonly string[]> = {
      SETUP: ["SELF_EVAL", "FIRST_REVIEW"], SELF_EVAL: ["FIRST_REVIEW"],
      FIRST_REVIEW: ["SUPPLEMENT", "FINAL_REVIEW"], SUPPLEMENT: ["FINAL_REVIEW"], FINAL_REVIEW: ["CLOSED"], CLOSED: [],
    };
    if (!edges[period.phase]?.includes(target)) return "Không được chuyển lùi, bỏ qua hoặc lặp giai đoạn này";
    if (!period.selfEvalStart || !period.selfEvalDeadline || period.selfEvalStart >= period.selfEvalDeadline) return "Kỳ đánh giá chưa có lịch tự chấm hợp lệ";
    if (!evaluations.length) return "Kỳ đánh giá chưa có hồ sơ để chuyển giai đoạn";
    if (target === "SELF_EVAL" && !(now >= period.selfEvalStart && now < period.selfEvalDeadline)) return "Chỉ được mở tự chấm trong cửa sổ đã cấu hình";
    if (target === "FIRST_REVIEW" && now < period.selfEvalDeadline) return "Chưa đến thời hạn kết thúc tự chấm";
    if (["SUPPLEMENT", "FINAL_REVIEW"].includes(target) && evaluations.some((item) => item.status === "DRAFT" || (!item.firstReviewedAt && item.status !== "FINALIZED"))) return "Cần hoàn tất thẩm định lần đầu cho mọi hồ sơ";
    if (target === "SUPPLEMENT" && !evaluations.some((item) => this.pending(item))) return "Không có hồ sơ chờ mở bổ sung; hãy chuyển sang Thẩm định cuối";
    if (target === "FINAL_REVIEW" && evaluations.some((item) => this.pending(item))) return "Còn hồ sơ chờ mở bổ sung; cần mở giai đoạn Bổ sung trước";
    if (target === "FINAL_REVIEW") {
      if (evaluations.some((item) => item.status === "SUPPLEMENT_REQUESTED" && (!item.supplementDeadline || now < item.supplementDeadline))) return "Còn hồ sơ đang trong vòng bổ sung chưa kết thúc";
    }
    if (target === "CLOSED" && evaluations.some((item) => item.status !== "FINALIZED" || !item.finalizedAt || !item.finalizedById
      || item.finalScore === null || item.finalPercent === null || !item.finalRating)) return "Chỉ được đóng kỳ khi mọi hồ sơ đã chốt đủ kết quả";
    return null;
  }

  private pending(item: Evaluation & { criterionScores?: { needsSupplement: boolean }[] }) {
    return item.status === "PENDING_REVIEW" && Boolean(item.firstReviewedAt) && !item.supplementRequestedAt && Boolean(item.criterionScores?.some((score) => score.needsSupplement));
  }

  /** Tạo lỗi 404 tiếng Việt, không trả chi tiết Prisma cho mã kỳ không tồn tại */
  private notFound() {
    return new NotFoundException({ code: ERROR_CODES.NOT_FOUND, message: "Không tìm thấy kỳ đánh giá" });
  }
}
