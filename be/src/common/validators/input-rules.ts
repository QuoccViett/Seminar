import { registerDecorator, type ValidationOptions } from "class-validator";

/** Giới hạn kích thước và phạm vi dữ liệu đầu vào thống nhất giữa BE và FE */
export const INPUT_LIMITS = {
  USERNAME_MIN: 3,
  USERNAME_MAX: 64,
  LOGIN_PASSWORD_MIN: 6,
  LOGIN_PASSWORD_MAX: 128,
  NEW_PASSWORD_MIN: 12,
  NEW_PASSWORD_MAX_BYTES: 72,
  FULL_NAME_MIN: 2,
  FULL_NAME_MAX: 100,
  EMAIL_MAX: 254,
  PHONE_LENGTH: 10,
  UNIT_CODE_MIN: 1,
  UNIT_CODE_MAX: 64,
  UNIT_NAME_MIN: 2,
  UNIT_NAME_MAX: 255,
  PERIOD_NAME_MIN: 2,
  PERIOD_NAME_MAX: 255,
  PERIOD_YEAR_MIN: 2000,
  PERIOD_YEAR_MAX: 2100,
  PERIOD_SCORE_MIN: 5,
  PERIOD_SCORE_MAX: 1000,
  THRESHOLD_LABEL_MIN: 1,
  THRESHOLD_LABEL_MAX: 80,
  CRITERION_CODE_MIN: 1,
  CRITERION_CODE_MAX: 32,
  CRITERION_NAME_MIN: 1,
  CRITERION_NAME_MAX: 255,
  CRITERION_EVIDENCE_MAX: 500,
  CRITERION_DESC_MAX: 2000,
  SORT_ORDER_MIN: 0,
  SORT_ORDER_MAX: 100000,
  AUDIT_ENTITY_ID_MAX: 128,
} as const;

export const USERNAME_REGEX = /^[A-Za-z0-9._-]{3,64}$/;
export const PHONE_REGEX = /^(?!0{10}$)\d{10}$/;
export const UNIT_CODE_REGEX = /^[A-Za-z0-9._-]{1,64}$/;
export const CRITERION_CODE_REGEX = /^[A-Za-z0-9._/-]{1,32}$/;
export const HEX_COLOR_REGEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
export const OTP_OR_RECOVERY_REGEX = /^(?:\d{6}|[A-Za-z0-9_-]{22})$/;
export const HTML_TAG_REGEX = /<\/?[a-z!][^>]*>|<[!/a-z]/i;
export const EMOJI_REGEX = /\p{Extended_Pictographic}|[\uFE0F\u200D]/u;

// eslint-disable-next-line no-control-regex -- Cố ý chặn mã điều khiển trong văn bản đầu vào
const SINGLE_LINE_CONTROL_REGEX = /[\x00-\x1f\x7f]/;
// eslint-disable-next-line no-control-regex -- Cố ý chặn mã điều khiển nguy hiểm, vẫn cho phép tab và xuống dòng
const MULTI_LINE_CONTROL_REGEX = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;

const COMMON_WEAK_PASSWORDS = new Set([
  "123456",
  "12345678",
  "123456789",
  "1234567890",
  "123456789012",
  "password1",
  "password123",
  "password123!",
  "password@123",
  "p@ssw0rd1234",
  "passw0rd@123",
  "qwerty123",
  "qwerty123456",
  "qwerty@12345",
  "admin123",
  "admin@123456",
  "admin123456!",
  "welcome@1234",
  "letmein@1234",
  "iloveyou@123",
  "changeme@123",
  "seminar@1234",
  "123456a",
  "abcd1234!@#%",
]);

const WEAK_SEQUENCES = ["0123456789", "abcdefghijklmnopqrstuvwxyz", "qwertyuiop", "asdfghjkl", "zxcvbnm"];

export function hasHtmlTag(value: string): boolean {
  return HTML_TAG_REGEX.test(value);
}

export function hasEmoji(value: string): boolean {
  return EMOJI_REGEX.test(value);
}

export function hasControlChars(value: string, allowMultiline = false): boolean {
  return (allowMultiline ? MULTI_LINE_CONTROL_REGEX : SINGLE_LINE_CONTROL_REGEX).test(value);
}

export function isNotBlankText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isSafeIdentifierText(value: unknown, allowMultiline = false): boolean {
  return typeof value === "string" && !hasHtmlTag(value) && !hasEmoji(value) && !hasControlChars(value, allowMultiline);
}

export function isSafePlainText(value: unknown, allowMultiline = true): boolean {
  return typeof value === "string" && !hasHtmlTag(value) && !hasControlChars(value, allowMultiline);
}

/** Kiểm tra độ mạnh mật khẩu mới: tối thiểu 12 ký tự, <= 72 byte UTF-8, không dấu cách,
 * đủ chữ hoa/thường/số/ký tự đặc biệt, không phổ biến, không lặp đơn điệu hoặc chứa tên đăng nhập.
 */
export function validateStrongPassword(password: string, username?: string, initialPassword?: string): string | null {
  if (typeof password !== "string" || !password.trim()) {
    return "Mật khẩu mới là bắt buộc và không được toàn dấu cách.";
  }
  if (/\s/.test(password)) {
    return "Mật khẩu mới không được chứa khoảng trắng.";
  }
  if ([...password].length < INPUT_LIMITS.NEW_PASSWORD_MIN) {
    return `Mật khẩu mới phải có ít nhất ${INPUT_LIMITS.NEW_PASSWORD_MIN} ký tự.`;
  }
  if (Buffer.byteLength(password, "utf8") > INPUT_LIMITS.NEW_PASSWORD_MAX_BYTES) {
    return `Mật khẩu mới không được quá ${INPUT_LIMITS.NEW_PASSWORD_MAX_BYTES} byte UTF-8.`;
  }
  const hasUpper = /\p{Lu}/u.test(password);
  const hasLower = /\p{Ll}/u.test(password);
  const hasDigit = /[0-9]/.test(password);
  const hasSymbol = /[^\p{L}\p{N}\s]/u.test(password);
  if (!hasUpper || !hasLower || !hasDigit || !hasSymbol) {
    return "Mật khẩu mới phải gồm chữ hoa, chữ thường, chữ số và ký tự đặc biệt.";
  }
  const lowered = password.toLocaleLowerCase();
  const normalizedUser = username?.trim().toLocaleLowerCase();
  if (
    (normalizedUser && normalizedUser.length >= 3 && lowered.includes(normalizedUser)) ||
    COMMON_WEAK_PASSWORDS.has(lowered) ||
    (initialPassword && password === initialPassword)
  ) {
    return "Mật khẩu mới không được chứa tên đăng nhập, mật khẩu mặc định hoặc mật khẩu phổ biến.";
  }
  if (new Set([...password]).size < 6 || /(.)\1{3,}/u.test(password)) {
    return "Mật khẩu mới quá đơn giản hoặc lặp nhiều ký tự giống nhau.";
  }
  const alphaNum = lowered.replace(/[^a-z0-9]/g, "");
  if (alphaNum.length >= 6 && WEAK_SEQUENCES.some((seq) => {
    for (let i = 0; i <= seq.length - 6; i++) {
      const slice = seq.slice(i, i + 6);
      if (alphaNum.includes(slice) || alphaNum.includes([...slice].reverse().join(""))) return true;
    }
    return false;
  })) {
    return "Mật khẩu mới không được chứa dãy ký tự liên tiếp dễ đoán (như 123456 hoặc qwerty).";
  }
  return null;
}

/** Từ chối chuỗi rỗng hoặc chỉ toàn khoảng trắng */
export function IsNotBlank(validationOptions?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: "isNotBlank",
      target: target.constructor,
      propertyName: String(propertyKey),
      options: { message: "Trường này không được để trống hoặc toàn dấu cách.", ...validationOptions },
      validator: {
        validate(value: unknown) {
          return isNotBlankText(value);
        },
      },
    });
  };
}

/** Cho phép undefined/null/chuỗi rỗng nhưng từ chối chuỗi chỉ gồm khoảng trắng */
export function IsNotBlankIfPresent(validationOptions?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: "isNotBlankIfPresent",
      target: target.constructor,
      propertyName: String(propertyKey),
      options: { message: "Nội dung không được chỉ gồm khoảng trắng.", ...validationOptions },
      validator: {
        validate(value: unknown) {
          if (value === undefined || value === null || value === "") return true;
          return isNotBlankText(value);
        },
      },
    });
  };
}

/** Kiểm tra độ dài sau khi cắt khoảng trắng đầu/cuối */
export function TrimmedLength(min: number, max: number, validationOptions?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: "trimmedLength",
      target: target.constructor,
      propertyName: String(propertyKey),
      options: { message: `Độ dài phải từ ${min} đến ${max} ký tự.`, ...validationOptions },
      validator: {
        validate(value: unknown) {
          if (typeof value !== "string") return false;
          const length = [...value.trim()].length;
          return length >= min && length <= max;
        },
      },
    });
  };
}

/** Chặn thẻ HTML, biểu tượng cảm xúc và ký tự điều khiển cho trường định danh */
export function NoHtmlOrEmoji(allowMultiline = false, validationOptions?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: "noHtmlOrEmoji",
      target: target.constructor,
      propertyName: String(propertyKey),
      options: { message: "Nội dung không được chứa thẻ HTML, biểu tượng cảm xúc hoặc ký tự điều khiển.", ...validationOptions },
      validator: {
        validate(value: unknown) {
          if (value === undefined || value === null || value === "") return true;
          return isSafeIdentifierText(value, allowMultiline);
        },
      },
    });
  };
}

/** Chặn thẻ HTML và ký tự điều khiển cho văn bản thuần */
export function NoHtml(allowMultiline = true, validationOptions?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: "noHtml",
      target: target.constructor,
      propertyName: String(propertyKey),
      options: { message: "Nội dung chỉ nhận văn bản thuần, không chứa thẻ HTML hoặc ký tự điều khiển.", ...validationOptions },
      validator: {
        validate(value: unknown) {
          if (value === undefined || value === null || value === "") return true;
          return isSafePlainText(value, allowMultiline);
        },
      },
    });
  };
}

/** Chặn mọi ký tự khoảng trắng */
export function NoWhitespace(validationOptions?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: "noWhitespace",
      target: target.constructor,
      propertyName: String(propertyKey),
      options: { message: "Giá trị không được chứa khoảng trắng.", ...validationOptions },
      validator: {
        validate(value: unknown) {
          if (typeof value !== "string") return false;
          return !/\s/.test(value);
        },
      },
    });
  };
}
