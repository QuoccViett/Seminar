import assert from "node:assert/strict";
import { test } from "node:test";
import { INITIAL_ACCOUNT_PASSWORD, isEncodedPasswordHash, temporaryPassword } from "../../../../src/common/security/temporary-password.js";

test("tạo và đặt lại tài khoản luôn dùng mật khẩu ban đầu thống nhất", () => {
  assert.equal(INITIAL_ACCOUNT_PASSWORD, "12345678");
  assert.ok(Array.from({ length: 100 }, () => temporaryPassword()).every(value => value === INITIAL_ACCOUNT_PASSWORD));
  assert.equal(isEncodedPasswordHash(temporaryPassword()), false);
  assert.equal(isEncodedPasswordHash("$2b$12$encoded-hash"), true);
});
