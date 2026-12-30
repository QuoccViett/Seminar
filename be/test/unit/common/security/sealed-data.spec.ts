import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { openSealedData, sealData } from "../../../../src/common/security/sealed-data.js";

test("AES-GCM từ chối sửa bytes, đổi đối tượng, sai khóa và plaintext", () => {
  const key = randomBytes(32).toString("base64");
  const original = Buffer.from("Dữ liệu minh chứng riêng tư");
  const sealed = sealData(original, key, "evidence:one");
  assert.deepEqual(openSealedData(sealed, key, "evidence:one"), original);
  assert.notDeepEqual(sealData(original, key, "evidence:one"), sealed);
  assert.throws(() => openSealedData(sealed, key, "evidence:two"));
  assert.throws(() => openSealedData(sealed, randomBytes(32).toString("base64"), "evidence:one"));
  const modified = Buffer.from(sealed); modified[modified.length - 1]! ^= 1;
  assert.throws(() => openSealedData(modified, key, "evidence:one"));
  assert.throws(() => openSealedData(original, key, "evidence:one"));
});
