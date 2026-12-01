-- Các kỳ đã tồn tại giữ nguyên cấu trúc/thang điểm; kỳ mới từ giao diện dùng FLAT_300.
ALTER TABLE "evaluation_periods" ADD COLUMN "criteria_mode" varchar NOT NULL DEFAULT 'LEGACY';
ALTER TABLE "evaluation_periods" ADD CONSTRAINT "evaluation_periods_criteria_mode_check"
  CHECK ("criteria_mode" IN ('LEGACY', 'FLAT_300'));

-- Chỉ khởi tạo điểm 0/không có nội dung mới được phép trước giờ mở.
-- Các cập nhật của đơn vị vẫn chịu toàn bộ kiểm tra cửa sổ tự chấm hiện có.
CREATE OR REPLACE FUNCTION "check_criterion_score_rules"() RETURNS trigger AS $$
DECLARE
  ev_period_id uuid;
  ev_status varchar;
  ev_deadline timestamp;
  ev_start timestamp;
  ev_published_at timestamp;
  cr_period_id uuid;
  cr_max_score decimal;
  self_changed boolean;
  supplement_changed boolean;
  rule_code varchar;
BEGIN
  SELECT e."period_id", e."status", e."supplement_start_at", e."supplement_deadline", p."published_at"
    INTO ev_period_id, ev_status, ev_start, ev_deadline, ev_published_at
  FROM "evaluations" e JOIN "evaluation_periods" p ON p."id" = e."period_id"
  WHERE e."id" = NEW."evaluation_id";
  SELECT "period_id", "max_score" INTO cr_period_id, cr_max_score
  FROM "criteria" WHERE "id" = NEW."criterion_id";
  IF ev_period_id IS DISTINCT FROM cr_period_id THEN
    RAISE EXCEPTION 'Tiêu chí chấm điểm không thuộc cùng đợt thi đua với hồ sơ'
      USING ERRCODE = '23514', DETAIL = 'SCORE_PERIOD_MISMATCH';
  END IF;
  IF EXISTS (SELECT 1 FROM "criteria" WHERE "parent_id" = NEW."criterion_id") THEN
    RAISE EXCEPTION 'Chỉ tiêu chí lá mới được phép chấm điểm'
      USING ERRCODE = '23514', DETAIL = 'SCORE_PARENT_CRITERION';
  END IF;
  IF NEW."self_score" > cr_max_score OR NEW."admin_score" > cr_max_score THEN
    RAISE EXCEPTION 'Điểm chấm không được vượt quá điểm tối đa của tiêu chí'
      USING ERRCODE = '23514', DETAIL = 'SCORE_EXCEEDS_MAXIMUM';
  END IF;
  IF TG_OP = 'INSERT' THEN
    self_changed := NEW."self_score" IS NOT NULL OR NEW."self_note" IS NOT NULL;
    IF ev_status = 'DRAFT' AND ev_published_at IS NOT NULL
       AND NEW."self_score" = 0 AND NEW."self_note" IS NULL
       AND NEW."admin_score" IS NULL AND NOT NEW."needs_supplement" THEN
      self_changed := false;
    END IF;
    supplement_changed := self_changed;
  ELSE
    self_changed := NEW."self_score" IS DISTINCT FROM OLD."self_score"
      OR NEW."self_note" IS DISTINCT FROM OLD."self_note";
    supplement_changed := self_changed;
  END IF;
  IF self_changed AND NOT (
    ev_status = 'DRAFT' AND ev_published_at IS NOT NULL
      AND statement_timestamp() >= (SELECT "self_eval_start" FROM "evaluation_periods" WHERE "id" = ev_period_id)
      AND statement_timestamp() < (SELECT "self_eval_deadline" FROM "evaluation_periods" WHERE "id" = ev_period_id)
    OR ev_status = 'SUPPLEMENT_REQUESTED' AND NEW."needs_supplement"
      AND ev_start IS NOT NULL AND statement_timestamp() >= ev_start
      AND ev_deadline IS NOT NULL AND statement_timestamp() < ev_deadline
  ) THEN
    RAISE EXCEPTION 'Đã hết thời gian được phép chỉnh sửa nội dung tự đánh giá'
      USING ERRCODE = '23514', DETAIL = 'SELF_EVALUATION_WINDOW_CLOSED';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."self_score" IS DISTINCT FROM OLD."self_score"
     AND NEW."admin_score" IS NOT DISTINCT FROM OLD."admin_score" THEN
    NEW."admin_score" := NULL;
    NEW."reviewed_by_id" := NULL;
    NEW."reviewed_at" := NULL;
  END IF;
  IF supplement_changed AND ev_status = 'SUPPLEMENT_REQUESTED' THEN
    NEW."supplemented_at" := statement_timestamp();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
