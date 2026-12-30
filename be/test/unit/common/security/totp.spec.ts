import assert from "node:assert/strict";
import { test } from "node:test";
import { newTotpSecret, totpAt, verifyTotp } from "../../../../src/common/security/totp.js";

test("TOTP khớp toàn bộ vector SHA-1 trong RFC 6238", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // gitleaks:allow RFC 6238 Appendix B public test vector
  for (const [time, code] of [[59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"], [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"]] as const) {
    assert.equal(totpAt(secret, Math.floor(time / 30), 8), code);
  }
});

test("TOTP chặn dùng lại, mã quá hạn và định dạng sai", () => {
  const secret = newTotpSecret(); const now = 1800000000000; const step = Math.floor(now / 30000);
  const code = totpAt(secret, step);
  assert.equal(verifyTotp(secret, code, -1, now), step);
  assert.equal(verifyTotp(secret, code, step, now), null);
  assert.equal(verifyTotp(secret, totpAt(secret, step - 2), -1, now), null);
  assert.equal(verifyTotp(secret, "12345x", -1, now), null);
  assert.match(secret, /^[A-Z2-7]{32}$/);
});
