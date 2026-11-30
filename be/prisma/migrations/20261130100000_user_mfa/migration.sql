CREATE TABLE "user_mfa" (
  "user_id" UUID NOT NULL PRIMARY KEY REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
  "secret_ciphertext" TEXT,
  "pending_secret" TEXT,
  "pending_expires_at" TIMESTAMP(6),
  "enabled_at" TIMESTAMP(6),
  "last_used_step" INTEGER NOT NULL DEFAULT -1,
  "recovery_hashes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]
);
