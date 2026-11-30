export const INITIAL_ACCOUNT_PASSWORD = "12345678";

/** Không dùng nhầm giá trị đã băm làm mật khẩu được cấp cho người dùng. */
export function isEncodedPasswordHash(value: string): boolean {
  return /^\$(?:2[abxy]\$|argon2(?:id|i|d)\$|scrypt\$|pbkdf2[^$]*\$)/i.test(value);
}

/** Tạo và đặt lại tài khoản dùng cùng mật khẩu ban đầu; người nhận bắt buộc đổi sau đăng nhập. */
export function temporaryPassword(): string {
  return INITIAL_ACCOUNT_PASSWORD;
}
