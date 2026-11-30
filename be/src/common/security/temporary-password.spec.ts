import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { temporaryPassword } from "./temporary-password.js";

test("mỗi tài khoản production có mật khẩu tạm riêng, không dùng mật khẩu chung", () => {
  const config = new ConfigService({ NODE_ENV: "production", INITIAL_ACCOUNT_PASSWORD: "shared-test" });
  const passwords = Array.from({ length: 100 }, () => temporaryPassword(config));
  assert.equal(new Set(passwords).size, 100);
  assert.ok(passwords.every(value => value.length === 36 && value !== "shared-test" && Buffer.byteLength(value) < 72));
  assert.equal(temporaryPassword(new ConfigService({ NODE_ENV: "test", INITIAL_ACCOUNT_PASSWORD: "fixture-test" })), "fixture-test");
});
