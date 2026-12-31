-- Cho phép 1 đơn vị có nhiều lịch sử tài khoản, nhưng tại mọi thời điểm chỉ tối đa 1 tài khoản đang hoạt động (is_active = true)
DROP INDEX IF EXISTS "users_unit_id_idx";
CREATE UNIQUE INDEX "users_unit_id_idx" ON "users" ("unit_id") WHERE ("unit_id" IS NOT NULL AND "is_active" = true);
CREATE INDEX IF NOT EXISTS "users_unit_id_lookup_idx" ON "users" ("unit_id");

-- Bổ sung trường liên kết định danh điện tử VNeID (sẵn sàng chuyển từ Mock sang OIDC thật của Nhà nước)
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "vneid_subject" VARCHAR,
  ADD COLUMN IF NOT EXISTS "vneid_citizen_id" VARCHAR,
  ADD COLUMN IF NOT EXISTS "vneid_full_name" VARCHAR,
  ADD COLUMN IF NOT EXISTS "vneid_level" INTEGER,
  ADD COLUMN IF NOT EXISTS "vneid_linked_at" TIMESTAMP(6);

CREATE UNIQUE INDEX IF NOT EXISTS "users_vneid_subject_idx" ON "users" ("vneid_subject") WHERE ("vneid_subject" IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS "users_vneid_citizen_id_idx" ON "users" ("vneid_citizen_id") WHERE ("vneid_citizen_id" IS NOT NULL);
