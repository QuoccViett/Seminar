import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const MAGIC = Buffer.from("SEMENC01");
export const SEALED_OVERHEAD = 36;

function keyBytes(key: string): Buffer {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(key)) throw new Error("Khóa mã hóa không hợp lệ");
  const bytes = Buffer.from(key, "base64");
  if (bytes.length !== 32 || bytes.toString("base64") !== key) throw new Error("Khóa mã hóa không hợp lệ");
  return bytes;
}

/** AAD ràng buộc bản mã với đối tượng, không cho tráo tệp hoặc seed giữa người dùng. */
export function sealData(bytes: Buffer, key: string, context: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(key), iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), ciphertext]);
}

export function isSealed(bytes: Buffer): boolean { return bytes.subarray(0, MAGIC.length).equals(MAGIC); }

/** Không tự nhận plaintext khi bật mã hóa; sai khóa hoặc sửa bytes đều bị từ chối. */
export function openSealedData(bytes: Buffer, key: string, context: string): Buffer {
  if (!isSealed(bytes) || bytes.length < SEALED_OVERHEAD) throw new Error("Bản mã không hợp lệ");
  const decipher = createDecipheriv("aes-256-gcm", keyBytes(key), bytes.subarray(8, 20));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(bytes.subarray(20, 36));
  return Buffer.concat([decipher.update(bytes.subarray(36)), decipher.final()]);
}
