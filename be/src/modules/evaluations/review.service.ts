import { checkVersion, reviewValues, writeScores } from "./score-batch.js";
import { ForbiddenException, HttpException, Inject, Injectable, NotFoundException, Optional, UnprocessableEntityException } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client.js";
import { randomUUID } from "node:crypto";
import type { CurrentUser } from "../../common/decorators/current-user.js";
import { AuditService } from "../../common/services/audit.service.js";
import { AllExceptionsFilter } from "../../common/filters/all-exceptions.filter.js";
import { lockPeriod } from "../../common/services/period-lock.js";
import { PrismaService } from "../../prisma/prisma.service.js";
import { RuntimeCache } from "../../common/services/runtime-cache.service.js";
import { afterCommit } from "../../prisma/commit-effects.js";
import { EvaluationStateService } from "./evaluation-state.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { reviewPermissions, supplementChanged } from "./review-policy.js";
import { periodLabel } from "../../common/utils/period-label.util.js";
import type { BatchFinalizeDto, BatchReviewDto, ReviewScoreDto, SupplementRequestDto } from "./dto/review.dto.js";

/** Thẩm định một lá từ snapshot đã khóa, ghi audit trong cùng giao dịch */
@Injectable()
export class ReviewService {
  /** Tiêm DB, audit và đồng bộ trạng thái dùng chung với scheduler */
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService, @Inject(EvaluationStateService) private readonly state: EvaluationStateService, @Inject(NotificationsService) private readonly notifications: NotificationsService, @Optional() @Inject(RuntimeCache) private readonly cache?: RuntimeCache) {}

  /** Khóa kỳ rồi hồ sơ, kiểm phase, trạng thái, tiêu chí và lý do trước khi lưu
   * Giờ và người duyệt lấy từ DB và phiên, điểm tối đa lấy từ tiêu chí cùng kỳ
   * Đồng bộ hết hạn bổ sung trước kiểm quyền, trả lỗi nghiệp vụ sau commit để giữ đồng bộ
   * Lỗi DB hoặc audit làm rollback toàn bộ và được bộ lọc HTTP chuẩn hóa
   */
  async review(id: string, criterionId: string, dto: ReviewScoreDto, user: CurrentUser) {
    if (user.role !== "ADMIN") throw new ForbiddenException({ code: "FORBIDDEN", message: "Chỉ quản trị viên được thẩm định hồ sơ" });
    const result = await this.prisma.$transaction(async (tx) => {
      if (this.cache) afterCommit(tx, "dashboard", () => this.cache!.invalidateBusiness());
      const ref = await tx.evaluation.findUnique({ where: { id }, select: { periodId: true } });
      if (!ref) throw new NotFoundException({ code: "NOT_FOUND", message: "Không tìm thấy hồ sơ" });
      await lockPeriod(tx, ref.periodId, "shared");
      await tx.$queryRaw`SELECT id FROM evaluations WHERE id = ${id}::uuid FOR UPDATE`;
      const evaluation = await tx.evaluation.findUnique({ where: { id }, include: { period: true } });
      if (!evaluation) throw new NotFoundException({ code: "NOT_FOUND", message: "Không tìm thấy hồ sơ" });
      const now = await this.state.databaseNow(tx);
      const current = await this.state.reconcileSupplement(tx, evaluation, evaluation.period, now);
      if (!reviewPermissions(evaluation.period, current, now).canReview) return { error: new ForbiddenException({ code: "REVIEW_LOCKED", message: "Hồ sơ chưa ở trạng thái được phép thẩm định" }) };
      const score = await tx.criterionScore.findUnique({ where: { evaluationId_criterionId: { evaluationId: id, criterionId } }, include: { criterion: { include: { children: { select: { id: true } } } } } });
      if (!score || score.criterion.periodId !== ref.periodId || score.criterion.children.length) return { error: new NotFoundException({ code: "NOT_FOUND", message: "Không tìm thấy tiêu chí lá trong hồ sơ" }) };
      checkVersion(score, dto.expectedUpdatedAt);
      const { value, note: comment } = reviewValues(score, score.criterion.maxScore, dto);
      const after = await tx.criterionScore.update({ where: { id: score.id }, data: { adminScore: value, adminComment: comment, reviewedById: user.id, reviewedAt: now, updatedAt: now } });
      if (evaluation.period.phase === "FIRST_REVIEW" && current.status === "PENDING_REVIEW" && current.firstReviewedAt) {
        await tx.evaluation.update({ where: { id }, data: { firstReviewedAt: null, updatedAt: now } });
      }
      await this.audit.record({ actorId: user.id, action: "REVIEW_SCORE", entity: "CriterionScore", entityId: score.id, before: { adminScore: score.adminScore?.toString() ?? null, adminComment: score.adminComment }, after: { adminScore: after.adminScore?.toString() ?? null, adminComment: after.adminComment } }, tx);
      return { value: { evaluationId: id, criterionId, adminScore: after.adminScore!.toNumber(), adminComment: after.adminComment, reviewedById: after.reviewedById, reviewedAt: after.reviewedAt!.toISOString() } };
    });
    if (result.error instanceof HttpException) throw result.error;
    return result.value;
  }

  /** Chấp nhận từng ô chưa có điểm Admin bằng điểm tự chấm trong một transaction
   * Khóa kỳ trước hồ sơ để tuần tự với lưu điểm, chuyển phase và các lệnh duyệt khác
   * Không ghi đè điểm đã duyệt, bỏ qua điểm tự chấm null và audit mỗi ô thực sự thay đổi
   */
  async acceptSelected(id: string, user: CurrentUser, ids: string[]) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 100 || new Set(ids.map(id => id.toLowerCase())).size !== ids.length) throw new UnprocessableEntityException("Cần chọn 1–100 tiêu chí khác nhau");
    return this.acceptAll(id, user, ids.map(value => value.toLowerCase()));
  }

  async acceptAll(id: string, user: CurrentUser, ids?: string[]) {
    if (user.role !== "ADMIN") throw new ForbiddenException({ code: "FORBIDDEN", message: "Chỉ quản trị viên được thẩm định hồ sơ" });
    return this.prisma.$transaction(async (tx) => {
      if (this.cache) afterCommit(tx, "dashboard", () => this.cache!.invalidateBusiness());
      const ref = await tx.evaluation.findUnique({ where: { id }, select: { periodId: true } });
      if (!ref) throw new NotFoundException({ code: "NOT_FOUND", message: "Không tìm thấy hồ sơ" });
      await lockPeriod(tx, ref.periodId, "shared");
      await tx.$queryRaw`SELECT id FROM evaluations WHERE id = ${id}::uuid FOR UPDATE`;
      const evaluation = await tx.evaluation.findUnique({ where: { id }, include: { period: true } });
      if (!evaluation) throw new NotFoundException({ code: "NOT_FOUND", message: "Không tìm thấy hồ sơ" });
      const now = await this.state.databaseNow(tx);
      const current = await this.state.reconcileSupplement(tx, evaluation, evaluation.period, now);
      if (!reviewPermissions(evaluation.period, current, now).canReview) return { error: new ForbiddenException({ code: "REVIEW_LOCKED", message: "Hồ sơ chưa ở trạng thái được phép thẩm định" }) };
      const candidates = await tx.criterionScore.findMany({ where: { evaluationId: id,
        ...(ids ? { criterionId: { in: ids } } : { adminScore: null, selfScore: { not: null } }),
        criterion: { periodId: ref.periodId, children: { none: {} } } }, select: {id:true, criterionId:true, adminScore:true, adminComment:true, selfScore:true} });
      const byId = new Map(candidates.map(s => [s.criterionId, s]));
      const results = (ids ?? candidates.map(s => s.criterionId)).map(criterionId => {
        const score = byId.get(criterionId);
        const reason = !score ? "Không thuộc hồ sơ" : score.adminScore !== null ? "Đã duyệt" : score.selfScore === null ? "Chưa tự chấm" : null;
        return { criterionId, ok: !reason, reason };
      });
      const scores = candidates.filter(s => s.adminScore === null && s.selfScore !== null);
      if (scores.length) {
        const updated = await tx.$executeRaw`UPDATE criterion_scores SET admin_score=self_score, admin_comment=NULL,
          reviewed_by_id=${user.id}::uuid, reviewed_at=${now}, updated_at=greatest(${now}::timestamp,updated_at+interval '1 millisecond')
          WHERE evaluation_id=${id}::uuid AND id IN (${Prisma.join(scores.map(s => Prisma.sql`${s.id}::uuid`))}) AND admin_score IS NULL AND self_score IS NOT NULL`;
        if (updated !== scores.length) throw new Error("Số dòng duyệt không khớp");
        await this.audit.recordMany(scores.map(score => ({ actorId: user.id, action: "REVIEW_SCORE", entity: "CriterionScore", entityId: score.id,
          before: { adminScore: null, adminComment: score.adminComment }, after: { adminScore: score.selfScore!.toString(), adminComment: null } })), tx);
      }
      return { evaluationId: id, acceptedCount: scores.length, ...(ids ? { results } : {}) };
    }, { timeout: 30_000, maxWait: 10_000 }).then((result) => {
      if ("error" in result) throw result.error;
      return result;
    });
  }

  /** Chốt dấu hoàn tất thẩm định lần đầu mà không chuyển phase hoặc chốt điểm
   * Chỉ hồ sơ chờ duyệt và mọi điểm lá đã có Admin mới được ghi mốc từ đồng hồ DB
   * Lệnh lặp trả snapshot cũ và không ghi audit trùng, mọi bước giữ cùng khóa hồ sơ
   */
  async completeFirstReview(id: string, user: CurrentUser) {
    if (user.role !== "ADMIN") throw new ForbiddenException({ code: "FORBIDDEN", message: "Chỉ quản trị viên được thẩm định hồ sơ" });
    return this.prisma.$transaction(async (tx) => {
      if (this.cache) afterCommit(tx, "dashboard", () => this.cache!.invalidateBusiness());
      const ref = await tx.evaluation.findUnique({ where: { id }, select: { periodId: true } });
      if (!ref) throw new NotFoundException({ code: "NOT_FOUND", message: "Không tìm thấy hồ sơ" });
      await lockPeriod(tx, ref.periodId, "shared");
      await tx.$queryRaw`SELECT id FROM evaluations WHERE id = ${id}::uuid FOR UPDATE`;
      const evaluation = await tx.evaluation.findUnique({ where: { id }, include: { period: true } });
      if (!evaluation) throw new NotFoundException({ code: "NOT_FOUND", message: "Không tìm thấy hồ sơ" });
      if (evaluation.firstReviewedAt) return { evaluationId: id, firstReviewedAt: evaluation.firstReviewedAt.toISOString() };
      if (evaluation.period.phase !== "FIRST_REVIEW" || evaluation.status !== "PENDING_REVIEW") throw new ForbiddenException({ code: "REVIEW_LOCKED", message: "Hồ sơ chưa ở trạng thái được phép hoàn tất thẩm định lần đầu" });
      const scores = await tx.criterionScore.findMany({ where: { evaluationId: id }, select: { adminScore: true } });
      const leafCount = await tx.criterion.count({ where: { periodId: ref.periodId, children: { none: {} } } });
      if (!leafCount || scores.length !== leafCount || scores.some((score) => score.adminScore === null)) throw new UnprocessableEntityException({ code: "BUSINESS_RULE_VIOLATION", message: "Cần thẩm định điểm cho mọi tiêu chí trước khi hoàn tất" });
      const now = await this.state.databaseNow(tx);
      await tx.evaluation.update({ where: { id }, data: { firstReviewedAt: now, updatedAt: now } });
      await this.audit.record({ actorId: user.id, action: "FIRST_REVIEW_COMPLETE", entity: "Evaluation", entityId: id, before: { firstReviewedAt: null }, after: { firstReviewedAt: now.toISOString() } }, tx);
      return { evaluationId: id, firstReviewedAt: now.toISOString() };
    });
  }

  /** Chốt kết quả một hồ sơ trong phase cuối sau khi giữ khóa kỳ và hồ sơ
   * View DB tính tổng Decimal và dùng fn_rating_for_percent với phần trăm chưa làm tròn
   * Không cho chốt lại hoặc chốt khi vòng bổ sung còn mở, trạng thái hết hạn được đồng bộ trước
   * Kết quả, lịch sử, audit và hộp thư cùng transaction, lỗi bất kỳ làm rollback toàn bộ
   */
  async finalize(id: string, user: CurrentUser) {
    if (user.role !== "ADMIN") throw new ForbiddenException({ code: "FORBIDDEN", message: "Chỉ quản trị viên được chốt hồ sơ" });
    const result = await this.prisma.$transaction(async (tx) => {
      if (this.cache) afterCommit(tx, "dashboard", () => this.cache!.invalidateBusiness());
      const ref = await tx.evaluation.findUnique({ where: { id }, select: { periodId: true } });
      if (!ref) throw new NotFoundException({ code: "NOT_FOUND", message: "Không tìm thấy hồ sơ" });
      await lockPeriod(tx, ref.periodId, "shared");
      await tx.$queryRaw`SELECT id FROM evaluations WHERE id = ${id}::uuid FOR UPDATE`;
      const evaluation = await tx.evaluation.findUnique({ where: { id }, include: { period: true } });
      if (!evaluation) throw new NotFoundException({ code: "NOT_FOUND", message: "Không tìm thấy hồ sơ" });
      const now = await this.state.databaseNow(tx);
      const current = await this.state.reconcileSupplement(tx, evaluation, evaluation.period, now);
      if (evaluation.period.phase !== "FINAL_REVIEW" || !current.firstReviewedAt || !["PENDING_REVIEW", "SUPPLEMENT_SUBMITTED", "SUPPLEMENT_EXPIRED"].includes(current.status)) return { error: new ForbiddenException({ code: "REVIEW_LOCKED", message: "Hồ sơ chưa đủ điều kiện để chốt kết quả" }) };
      if (!await this.scoresReady(tx, id, ref.periodId)) return { error: new UnprocessableEntityException({ code: "BUSINESS_RULE_VIOLATION", message: "Cần thẩm định đầy đủ các tiêu chí và chấm lại nội dung đã thay đổi sau bổ sung trước khi chốt" }) };
      const [totals] = await tx.$queryRaw<{ current_total: Prisma.Decimal; current_percent: Prisma.Decimal; suggested_rating: string | null }[]>`SELECT current_total, current_percent, suggested_rating FROM v_evaluation_totals WHERE evaluation_id = ${id}::uuid`;
      if (!totals?.suggested_rating) return { error: new UnprocessableEntityException({ code: "BUSINESS_RULE_VIOLATION", message: "Kỳ đánh giá chưa có ngưỡng xếp loại phù hợp" }) };
      // Lấy nhãn cùng snapshot chốt để kết quả FE không giữ nhãn từ preview đã cũ
      // Cấu hình ngưỡng đã khóa sau công bố, nhãn này tương ứng chính xác mã xếp loại vừa tính
      const threshold = await tx.ratingThreshold.findFirstOrThrow({ where: { periodId: ref.periodId, rating: totals.suggested_rating }, select: { label: true } });
      const after = await tx.evaluation.update({ where: { id }, data: { status: "FINALIZED", finalScore: totals.current_total, finalPercent: totals.current_percent, finalRating: totals.suggested_rating, finalizedById: user.id, finalizedAt: now, updatedAt: now } });
      await tx.statusHistory.create({ data: { id: randomUUID(), evaluationId: id, actorId: user.id, fromStatus: current.status, toStatus: "FINALIZED", comment: "Đã chốt kết quả thẩm định", createdAt: now } });
      await this.audit.record({ actorId: user.id, action: "FINALIZE", entity: "Evaluation", entityId: id, before: { status: current.status }, after: { status: after.status, finalScore: totals.current_total.toString(), finalPercent: totals.current_percent.toString(), finalRating: totals.suggested_rating } }, tx);
      const recipients = await tx.user.findMany({ where: { role: "UNIT", unitId: current.unitId, isActive: true }, select: { id: true } });
      for (const recipient of recipients) await this.notifications.notifyUser(tx, { userId: recipient.id, type: "EVALUATION_FINALIZED", title: "Đã chốt kết quả đánh giá", body: `Kết quả ${periodLabel(evaluation.period.name, true)} đã được chốt`, dedupeKey: `EVALUATION_FINALIZED:${id}`, refType: "EVALUATION", refId: id });
      return { value: { evaluationId: id, finalScore: totals.current_total.toNumber(), finalPercent: totals.current_percent.toNumber(), finalRating: totals.suggested_rating, finalRatingLabel: threshold.label, finalizedById: user.id, finalizedAt: now.toISOString() } };
    }, { timeout: 30_000, maxWait: 10_000 });
    if (result.error) throw result.error;
    return result.value;
  }

  /** Lưu thay thế toàn bộ tiêu chí chờ mở, chưa cấp quyền UNIT hoặc gửi thông báo.
   * Danh sách rỗng bỏ các đánh dấu; khóa cùng kỳ để tuần tự với lệnh mở bổ sung chung.
   */
  async requestSupplement(id: string, dto: SupplementRequestDto, user: CurrentUser) {
    if (user.role !== "ADMIN") throw new ForbiddenException({ code: "FORBIDDEN", message: "Chỉ quản trị viên được yêu cầu bổ sung" });
    return this.prisma.$transaction(async (tx) => {
      if (this.cache) afterCommit(tx, "dashboard", () => this.cache!.invalidateBusiness());
      const ref = await tx.evaluation.findUnique({ where: { id }, select: { periodId: true } });
      if (!ref) throw new NotFoundException({ code: "NOT_FOUND", message: "Không tìm thấy hồ sơ" });
      await lockPeriod(tx, ref.periodId, "shared");
      await tx.$queryRaw`SELECT id FROM evaluations WHERE id = ${id}::uuid FOR UPDATE`;
      const evaluation = await tx.evaluation.findUnique({ where: { id }, include: { period: true } });
      if (!evaluation) throw new NotFoundException({ code: "NOT_FOUND", message: "Không tìm thấy hồ sơ" });
      if (evaluation.period.phase !== "FIRST_REVIEW" || evaluation.status !== "PENDING_REVIEW" || evaluation.supplementRequestedAt) throw new ForbiddenException({ code: "REVIEW_LOCKED", message: "Chỉ được sửa yêu cầu chờ mở trong thẩm định lần đầu" });
      const scores = await tx.criterionScore.findMany({ where: { evaluationId: id, criterionId: { in: dto.items.map((item) => item.criterionId) }, criterion: { children: { none: {} }, periodId: ref.periodId } } });
      if (scores.length !== dto.items.length || dto.items.some((item) => !item.note.trim())) throw new UnprocessableEntityException({ code: "BUSINESS_RULE_VIOLATION", message: "Mỗi tiêu chí lá được chọn phải thuộc hồ sơ và có yêu cầu bổ sung" });
      const now = await this.state.databaseNow(tx);
      await tx.criterionScore.updateMany({ where: { evaluationId: id, needsSupplement: true }, data: { needsSupplement: false, supplementNote: null, updatedAt: now } });
      for (const item of dto.items) {
        const score = scores.find((row) => row.criterionId === item.criterionId)!;
        await tx.criterionScore.update({ where: { id: score.id }, data: { needsSupplement: true, supplementNote: item.note.trim(), updatedAt: now } });
      }
      await this.audit.record({ actorId: user.id, action: "SUPPLEMENT_REQUEST", entity: "Evaluation", entityId: id, after: { pending: true, items: dto.items.map((item) => ({ criterionId: item.criterionId, note: item.note.trim() })) } }, tx);
      return { evaluationId: id, status: evaluation.status, pending: true, criteriaCount: dto.items.length };
    }, { timeout: 30_000, maxWait: 10_000 });
  }

  /** Chốt chỉ khi mọi tiêu chí đã được thẩm định, kể cả nội dung thay đổi sau bổ sung. */
  private async scoresReady(tx: Prisma.TransactionClient, id: string, periodId: string) {
    const scores = await tx.criterionScore.findMany({ where: { evaluationId: id, criterion: { children: { none: {} } } }, include: { evidences: true } });
    const leafCount = await tx.criterion.count({ where: { periodId, children: { none: {} } } });
    return leafCount > 0 && scores.length === leafCount && scores.every((score) => score.adminScore !== null
      && (!score.needsSupplement || !supplementChanged(score) || Boolean(score.reviewedAt && score.supplementBaseline
        && score.reviewedAt > new Date((score.supplementBaseline as { capturedAt: string }).capturedAt))));
  }

  /** Một snapshot có khóa; chỉ tách nhóm thực sự lỗi bên trong savepoint. */
  async batchReview(id: string, dto: BatchReviewDto, user: CurrentUser) {
    if (user.role !== "ADMIN") throw new ForbiddenException();
    return this.prisma.$transaction(async tx => {
      const ref = await tx.evaluation.findUniqueOrThrow({ where: { id }, select: { periodId: true } });
      await lockPeriod(tx, ref.periodId, "shared");
      await tx.$queryRaw`SELECT id FROM evaluations WHERE id = ${id}::uuid FOR UPDATE`;
      const record = await tx.evaluation.findUniqueOrThrow({ where: { id }, include: { period: true } });
      const scores = await tx.criterionScore.findMany({ where: { evaluationId: id, criterionId: { in: dto.items.map(i => i.criterionId) },
        criterion: { periodId: ref.periodId, children: { none: {} } } }, include: { criterion: true } });
      const now = await this.state.databaseNow(tx);
      const current = await this.state.reconcileSupplement(tx, record, record.period, now);
      if (this.cache) afterCommit(tx, "dashboard", () => this.cache!.invalidateBusiness());
      const batchResult = await writeScores(tx, this.audit, current, record.period, scores, scores.map(s => s.criterion), dto.items, user.id, true, now);
      if (record.period.phase === "FIRST_REVIEW" && current.status === "PENDING_REVIEW" && current.firstReviewedAt && batchResult.results.some((item) => item.ok)) {
        await tx.evaluation.update({ where: { id }, data: { firstReviewedAt: null, updatedAt: now } });
      }
      return batchResult;
    }, { timeout: 30000, maxWait: 10000 });
  }

  /** Chốt từng hồ sơ tuần tự bằng use-case đơn, giữ kết quả độc lập và đúng thứ tự
   * Các lỗi được chuẩn hóa sau rollback của từng transaction, không lộ SQL hoặc provider
   */
  async batchFinalize(dto: BatchFinalizeDto, user: CurrentUser) {
    if (user.role !== "ADMIN") throw new ForbiddenException({ code: "FORBIDDEN", message: "Chỉ quản trị viên được chốt hồ sơ" });
    const filter = new AllExceptionsFilter();
    const results = [];
    for (const evaluationId of dto.evaluationIds) {
      try { results.push({ evaluationId, ok: true, data: await this.finalize(evaluationId, user) }); }
      catch (error) { results.push({ evaluationId, ok: false, error: filter.toApiError(error) }); }
    }
    return { results };
  }

  /** Xem trước điểm hiệu lực và khả năng chốt cho từng hồ sơ trong snapshot DB
   * View dùng cùng công thức với lệnh chốt, không ghi trạng thái hay coi preview là quyền
   * Hết hạn bổ sung được nhận diện bằng giờ DB, lệnh chốt sẽ đồng bộ và kiểm lại sau khóa
   */
  async previewFinalize(dto: BatchFinalizeDto, user: CurrentUser) {
    if (user.role !== "ADMIN") throw new ForbiddenException({ code: "FORBIDDEN", message: "Chỉ quản trị viên được xem kết quả thẩm định" });
    const results = [];
    for (const evaluationId of dto.evaluationIds) {
      const entry = await this.prisma.$transaction(async (tx) => {
        const evaluation = await tx.evaluation.findUnique({ where: { id: evaluationId }, include: { period: { include: { ratingThresholds: true } }, unit: { select: { name: true } } } });
        if (!evaluation) return { evaluationId, ok: false, error: { statusCode: 404, code: "NOT_FOUND", message: "Không tìm thấy hồ sơ", details: [] } };
        const now = await this.state.databaseNow(tx);
        const expired = evaluation.status === "SUPPLEMENT_REQUESTED" && evaluation.supplementDeadline !== null && now >= evaluation.supplementDeadline;
        const eligibleStatus = ["PENDING_REVIEW", "SUPPLEMENT_SUBMITTED", "SUPPLEMENT_EXPIRED"].includes(evaluation.status) || expired;
        const [totals] = await tx.$queryRaw<{ current_total: Prisma.Decimal; current_percent: Prisma.Decimal; suggested_rating: string | null }[]>`SELECT current_total, current_percent, suggested_rating FROM v_evaluation_totals WHERE evaluation_id = ${evaluationId}::uuid`;
        const canFinalize = evaluation.period.phase === "FINAL_REVIEW" && Boolean(evaluation.firstReviewedAt) && eligibleStatus && Boolean(totals?.suggested_rating) && await this.scoresReady(tx, evaluationId, evaluation.periodId);
        return { evaluationId, ok: true, data: { unitName: evaluation.unit.name, periodName: evaluation.period.name, score: totals?.current_total.toNumber() ?? null, percent: totals?.current_percent.toNumber() ?? null, rating: totals?.suggested_rating ?? null, ratingLabel: evaluation.period.ratingThresholds.find((item) => item.rating === totals?.suggested_rating)?.label ?? null, canFinalize, message: canFinalize ? "Hồ sơ đủ điều kiện chốt tại thời điểm xem" : "Hồ sơ chưa đủ điều kiện chốt", serverTime: now.toISOString() } };
      }, { isolationLevel: "RepeatableRead" });
      results.push(entry);
    }
    return { results };
  }
}
