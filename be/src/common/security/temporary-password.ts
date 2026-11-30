import { randomBytes } from "node:crypto";
import type { ConfigService } from "@nestjs/config";

/** Production cấp bí mật riêng cho từng tài khoản/lần reset; giá trị cố định chỉ dành cho fixture demo. */
export function temporaryPassword(config?: ConfigService): string {
  return config?.get("NODE_ENV") === "production"
    ? `Aa1!${randomBytes(24).toString("base64url")}`
    : config?.get<string>("INITIAL_ACCOUNT_PASSWORD") ?? "123456";
}
