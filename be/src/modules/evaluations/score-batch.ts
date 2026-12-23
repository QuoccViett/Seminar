import { ConflictException, ForbiddenException, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { Prisma, type CriterionScore, type Evaluation, type EvaluationPeriod } from "../../generated/prisma/client.js";
import type { AuditService } from "../../common/services/audit.service.js";
import { AllExceptionsFilter } from "../../common/filters/all-exceptions.filter.js";
import type { BatchReviewItemDto } from "./dto/review.dto.js";
import type { BatchSelfScoreItemDto } from "./dto/evaluation.dto.js";
import { selfLockedReason } from "./evaluation-policy.js";
import { reviewPermissions } from "./review-policy.js";

type Item = BatchReviewItemDto | BatchSelfScoreItemDto;
type Leaf = { id: string; maxScore: Prisma.Decimal; allowText: boolean };
type Change = { score: CriterionScore; value: Prisma.Decimal | null; note: string | null };
type Result = { criterionId: string; ok: boolean; data?: object; error?: object };

export function checkVersion(score: CriterionScore, expected?: string) {
  if (expected !== undefined && score.updatedAt.getTime() !== Date.parse(expected)) {
    throw new ConflictException({
      code: "SCORE_CHANGED",
      message: "Dòng đã thay đổi. Tải lại, đối chiếu và bỏ nháp cũ trước khi sửa.",
    });
  }
}
function rule(message: string): never {
  throw new UnprocessableEntityException({ code: "BUSINESS_RULE_VIOLATION", message });
}
export function reviewValues(score: CriterionScore, max: Prisma.Decimal, dto: Omit<BatchReviewItemDto, "criterionId">) {
  const value = new Prisma.Decimal(dto.adminScore);
  if (value.gt(max)) rule("Điểm thẩm định không được vượt quá điểm tối đa của tiêu chí");
  const note = dto.adminComment === undefined ? score.adminComment : dto.adminComment?.trim() || null;
  if ((score.selfScore === null || !value.eq(score.selfScore)) && !note?.trim())
    rule("Cần nhập lý do khi điểm thẩm định khác điểm tự chấm hoặc chưa có điểm tự chấm");
  return { score, value, note };
}

export function selfValues(
  score: CriterionScore,
  leaf: Leaf,
  period: EvaluationPeriod,
  dto: Omit<BatchSelfScoreItemDto, "criterionId">,
) {
  if (dto.selfScore === undefined && dto.selfNote === undefined) rule("Cần gửi điểm tự chấm hoặc diễn giải để lưu");
  if (dto.selfScore != null && leaf.maxScore.lt(dto.selfScore)) rule("Điểm tự chấm không được vượt quá điểm tối đa của tiêu chí");
  if (!leaf.allowText && dto.selfNote?.trim()) rule("Tiêu chí này không cho phép minh chứng bằng diễn giải");
  const value =
    dto.selfScore === undefined
      ? score.selfScore
      : dto.selfScore === null && period.criteriaMode !== "FLAT_300"
        ? null
        : new Prisma.Decimal(dto.selfScore ?? 0);
  return { score, value, note: dto.selfNote === undefined ? score.selfNote : dto.selfNote };
}

// Caller holds period then evaluation locks; database triggers re-check the window at statement time.
export async function writeScores(
  tx: Prisma.TransactionClient,
  audit: AuditService,
  evaluation: Evaluation,
  period: EvaluationPeriod,
  scores: CriterionScore[],
  leaves: Leaf[],
  items: Item[],
  actorId: string,
  review: boolean,
  now: Date,
) {
  const filter = new AllExceptionsFilter();
  const byId = new Map(scores.map((s) => [s.criterionId, s]));
  const criteria = new Map(leaves.map((c) => [c.id, c]));
  const results = new Map<string, Result>();
  const pending: Change[] = [];
  const id = evaluation.id;
  const invalidate = !review && evaluation.status === "SUPPLEMENT_REQUESTED";
  function success({ score, value, note }: Change, stamp: Date) {
    const criterionId = score.criterionId;
    const data = review
      ? { adminScore: value!.toNumber(), adminComment: note, reviewedById: actorId, reviewedAt: now.toISOString() }
      : { selfScore: value?.toNumber() ?? null, selfNote: note };
    results.set(criterionId, {
      criterionId,
      ok: true,
      data: { ...data, evaluationId: id, criterionId, updatedAt: stamp.toISOString() },
    });
  }
  for (const item of items) {
    const { criterionId } = item;
    try {
      const score = byId.get(criterionId),
        leaf = criteria.get(criterionId);
      const reason = review
        ? !reviewPermissions(period, evaluation, now).canReview && "Hồ sơ chưa ở trạng thái được phép thẩm định"
        : selfLockedReason(period, evaluation, now, score?.needsSupplement);
      if (reason) throw new ForbiddenException({ code: review ? "REVIEW_LOCKED" : "SELF_EVALUATION_LOCKED", message: reason });
      if (!score || !leaf) throw new NotFoundException({ code: "NOT_FOUND", message: "Không tìm thấy tiêu chí lá trong hồ sơ" });
      checkVersion(score, item.expectedUpdatedAt);
      const change = "adminScore" in item ? reviewValues(score, leaf.maxScore, item) : selfValues(score, leaf, period, item);
      if (!review && change.value?.toString() === score.selfScore?.toString() && change.note === score.selfNote)
        success(change, score.updatedAt);
      else pending.push(change);
    } catch (error) {
      results.set(criterionId, { criterionId, ok: false, error: filter.toApiError(error) });
    }
  }
  async function save(group: Change[]): Promise<void> {
    if (!group.length) return;
    await tx.$executeRaw`SAVEPOINT score_group`;
    const values = Prisma.join(
      group.map(
        ({ score, value, note }) =>
          Prisma.sql`(${score.id}::uuid,${score.criterionId}::uuid,${value?.toString() ?? null}::numeric,${note}::text)`,
      ),
    );
    const fields = review
      ? Prisma.sql`admin_score=v.points, admin_comment=v.note, reviewed_at=${now}, reviewed_by_id=${actorId}::uuid`
      : Prisma.sql`self_score=v.points, self_note=v.note ${invalidate ? Prisma.sql`,admin_score=NULL,admin_comment=NULL,reviewed_at=NULL,reviewed_by_id=NULL` : Prisma.empty}`;
    try {
      const changed = await tx.$queryRaw<{ id: string; updated_at: Date }[]>`
        UPDATE criterion_scores s SET ${fields}, updated_at=greatest(${now}::timestamp, date_trunc('milliseconds',s.updated_at)+interval '1 millisecond')
        FROM (VALUES ${values}) AS v(id,criterion_id,points,note)
        WHERE s.evaluation_id=${id}::uuid AND s.id=v.id AND s.criterion_id=v.criterion_id RETURNING s.id,s.updated_at`;
      const stamps = new Map(changed.map((r) => [r.id, r.updated_at]));
      if (stamps.size !== group.length || group.some((c) => !stamps.has(c.score.id))) throw new Error("Không khớp kết quả ghi");
      await audit.recordMany(
        group.map(({ score, value, note }) => ({
          actorId,
          action: review ? "REVIEW_SCORE" : "SELF_SCORE",
          entity: "CriterionScore",
          entityId: score.id,
          before: review
            ? { adminScore: score.adminScore?.toString() ?? null, adminComment: score.adminComment }
            : {
                selfScore: score.selfScore?.toNumber() ?? null,
                selfNote: score.selfNote,
                adminScore: score.adminScore?.toNumber() ?? null,
                adminComment: score.adminComment,
              },
          after: review
            ? { adminScore: value!.toString(), adminComment: note }
            : {
                selfScore: value?.toNumber() ?? null,
                selfNote: note,
                adminScore: invalidate ? null : (score.adminScore?.toNumber() ?? null),
                adminComment: invalidate ? null : score.adminComment,
              },
        })),
        tx,
      );
      await tx.$executeRaw`RELEASE SAVEPOINT score_group`;
      for (const change of group) success(change, stamps.get(change.score.id)!);
    } catch (error) {
      const safe = filter.toApiError(error);
      if (safe.statusCode >= 500 && !(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2004"))
        throw error;
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT score_group`;
      await tx.$executeRaw`RELEASE SAVEPOINT score_group`;
      if (group.length === 1) {
        const criterionId = group[0]!.score.criterionId;
        results.set(criterionId, { criterionId, ok: false, error: safe });
      } else {
        const mid = Math.floor(group.length / 2);
        await save(group.slice(0, mid));
        await save(group.slice(mid));
      }
    }
  }
  await save(pending);
  return { results: items.map((i) => results.get(i.criterionId)!) };
}
