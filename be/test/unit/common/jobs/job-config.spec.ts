import assert from "node:assert/strict";
import { test } from "node:test";
import { validateEnvironment } from "../../../../src/config/env.validation.js";

test("cấu hình queue nhận mặc định và từ chối prefix/giới hạn không hợp lệ", () => {
  const base = { NODE_ENV: "test", DATABASE_URL: "postgresql://test:test@127.0.0.1/test", JWT_SECRET: "test-only-secret-longer-than-32-characters", WEB_ORIGINS: "http://localhost:5173" };
  const config = validateEnvironment(base);
  assert.equal(config.BACKGROUND_QUEUE_ENABLED, true);
  assert.equal(config.QUEUE_PREFIX, "seminar");
  assert.equal(config.REPORT_EXPORT_CONCURRENCY, 2);
  assert.equal(config.REPORT_EXPORT_WAIT_MS, 110000);
  for (const invalid of [{ QUEUE_PREFIX: "bad:prefix" }, { QUEUE_PREFIX: "" }, { REPORT_EXPORT_CONCURRENCY: 0 }, { REPORT_EXPORT_CONCURRENCY: 11 }, { REPORT_EXPORT_WAIT_MS: 0 }, { REPORT_EXPORT_WAIT_MS: 120001 }]) {
    assert.throws(() => validateEnvironment({ ...base, ...invalid }), /Cấu hình không hợp lệ/);
  }
});
