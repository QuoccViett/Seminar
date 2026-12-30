import assert from "node:assert/strict";
import { test } from "node:test";
import { validateEnvironment } from "../../../src/config/env.validation.js";

const production = {
  NODE_ENV: "production", DATABASE_URL: "postgresql://localhost/test",
  JWT_SECRET: "a".repeat(64), INITIAL_ACCOUNT_PASSWORD: "test-only-password-2026",
  WEB_ORIGINS: "https://demo.example.test", PUBLIC_APP_URL: "https://demo.example.test",
  REDIS_URL: "redis://localhost:6379",
  MFA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  STORAGE_ENCRYPTION_KEY: Buffer.alloc(32, 2).toString("base64"),
};

test("production bắt buộc kiểm phiên và từ chối fail-open", () => {
  const result = validateEnvironment(production);
  assert.equal(result.SESSION_FAIL_OPEN, false);
  assert.equal(result.SINGLE_SESSION_ENABLED, true);
  assert.throws(() => validateEnvironment({ ...production, SESSION_FAIL_OPEN: true }), /SESSION_FAIL_OPEN/);
  assert.throws(() => validateEnvironment({ ...production, SINGLE_SESSION_ENABLED: false }), /SINGLE_SESSION_ENABLED/);
});

test("mật khẩu ban đầu mặc định và cấu hình cũ đều được chuẩn hóa thành 12345678", () => {
  const { INITIAL_ACCOUNT_PASSWORD: ignored, ...withoutPassword } = production;
  assert.ok(ignored);
  assert.equal(validateEnvironment(withoutPassword).INITIAL_ACCOUNT_PASSWORD, "12345678");
  assert.equal(validateEnvironment(production).INITIAL_ACCOUNT_PASSWORD, "12345678");
});

test("production chặn thiếu Redis/MFA, kho plaintext; scanner tùy chọn nhưng bật phải đủ cấu hình", () => {
  assert.throws(() => validateEnvironment({ ...production, REDIS_URL: "" }), /REDIS_URL/);
  assert.throws(() => validateEnvironment({ ...production, MFA_ENCRYPTION_KEY: "" }), /MFA_ENCRYPTION_KEY/);
  assert.throws(() => validateEnvironment({ ...production, MFA_REQUIRED_ROLES: "" }), /MFA_REQUIRED_ROLES/);
  assert.throws(() => validateEnvironment({ ...production, STORAGE_ENABLED: true, STORAGE_PROVIDER: "local" }), /plaintext/);
  assert.doesNotThrow(() => validateEnvironment({ ...production, STORAGE_ENABLED: true, STORAGE_PROVIDER: "encrypted-local", MALWARE_SCAN_ENABLED: false }));
  assert.throws(() => validateEnvironment({ ...production, MALWARE_SCAN_ENABLED: true }), /CLAMAV_HOST/);
  assert.doesNotThrow(() => validateEnvironment({ ...production, STORAGE_ENABLED: true, STORAGE_PROVIDER: "encrypted-local", MALWARE_SCAN_ENABLED: true, CLAMAV_HOST: "clamav" }));
  assert.throws(() => validateEnvironment({ ...production, STORAGE_ENCRYPTION_KEY: production.MFA_ENCRYPTION_KEY }), /độc lập/);
});

test("consumer mặc định chạy cùng API, chỉ chấp nhận hai chế độ đã hỗ trợ", () => {
  assert.equal(validateEnvironment(production).BACKGROUND_WORKER_MODE, "embedded");
  assert.equal(validateEnvironment({ ...production, BACKGROUND_WORKER_MODE: "external" }).BACKGROUND_WORKER_MODE, "external");
  assert.throws(() => validateEnvironment({ ...production, BACKGROUND_WORKER_MODE: "invalid" }), /BACKGROUND_WORKER_MODE/);
});

test("SameSite None chỉ hợp lệ với cấu hình HTTPS production", () => {
  assert.doesNotThrow(() => validateEnvironment({ ...production, BROWSER_COOKIE_SAME_SITE: "none" }));
  assert.throws(() => validateEnvironment({ ...production, NODE_ENV: "development", BROWSER_COOKIE_SAME_SITE: "none" }), /SameSite/);
});
