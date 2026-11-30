import { randomBytes } from "node:crypto";
import type { ConfigService } from "@nestjs/config";

/** Không dùng nhầm giá trị đã băm làm mật khẩu được cấp cho người dùng. */
export function isEncodedPasswordHash(value: string): boolean {
  return /^\$(?:2[abxy]\$|argon2(?:id|i|d)\$|scrypt\$|pbkdf2[^$]*\$)/i.test(value);
}

/** Production cấp bí mật riêng cho từng tài khoản/lần reset; giá trị cố định chỉ dành cho fixture demo. */
export function temporaryPassword(config?: ConfigService): string {
  const password = config?.get("NODE_ENV") === "production"
    ? `Aa1!${randomBytes(24).toString("base64url")}`
    : config?.get<string>("INITIAL_ACCOUNT_PASSWORD") ?? "123456";
  if (isEncodedPasswordHash(password)) throw new Error("INITIAL_ACCOUNT_PASSWORD phải là mật khẩu đăng nhập dạng rõ, không phải bản băm.");
  return password;
}
