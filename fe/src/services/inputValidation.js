/** Bộ hằng số, regex và Ant Design Form rules đồng bộ 1:1 với backend (be/src/common/validators/input-rules.ts) */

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
  SEARCH_MAX: 100,
  AUDIT_ACTOR_MAX: 64,
  AUDIT_ENTITY_ID_MAX: 128,
};

export const USERNAME_REGEX = /^[A-Za-z0-9._-]{3,64}$/;
export const PHONE_REGEX = /^(?!0{10}$)\d{10}$/;
export const UNIT_CODE_REGEX = /^[A-Za-z0-9._-]{1,64}$/;
export const CRITERION_CODE_REGEX = /^[A-Za-z0-9._/-]{1,32}$/;
export const HEX_COLOR_REGEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
export const OTP_OR_RECOVERY_REGEX = /^(?:\d{6}|[A-Za-z0-9_-]{22})$/;
export const AUDIT_ACTOR_REGEX = /^(?:SYSTEM|Hệ thống|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
export const HTML_TAG_REGEX = /<\/?[a-z!][^>]*>|<[!/a-z]/i;
export const EMOJI_REGEX = /\p{Extended_Pictographic}|[\uFE0F\u200D]/u;

// eslint-disable-next-line no-control-regex
const SINGLE_LINE_CONTROL_REGEX = /[\x00-\x1f\x7f]/;
// eslint-disable-next-line no-control-regex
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

export function hasHtmlTag(value) {
  return typeof value === "string" && HTML_TAG_REGEX.test(value);
}

export function hasEmoji(value) {
  return typeof value === "string" && EMOJI_REGEX.test(value);
}

export function hasControlChars(value, allowMultiline = false) {
  return typeof value === "string" && (allowMultiline ? MULTI_LINE_CONTROL_REGEX : SINGLE_LINE_CONTROL_REGEX).test(value);
}

export function isSafeIdentifierText(value, allowMultiline = false) {
  return typeof value === "string" && !hasHtmlTag(value) && !hasEmoji(value) && !hasControlChars(value, allowMultiline);
}

export function isSafePlainText(value, allowMultiline = true) {
  return typeof value === "string" && !hasHtmlTag(value) && !hasControlChars(value, allowMultiline);
}

export function utf8ByteLength(value) {
  return new TextEncoder().encode(String(value ?? "")).length;
}

export function safeIdentifierRule(message = "Không được chứa thẻ HTML, biểu tượng cảm xúc hoặc ký tự điều khiển.", allowMultiline = false) {
  return {
    validator(_, value) {
      if (value == null || value === "") return Promise.resolve();
      return isSafeIdentifierText(String(value), allowMultiline) ? Promise.resolve() : Promise.reject(new Error(message));
    },
  };
}

export function notBlankIfPresentRule(message = "Nội dung không được chỉ gồm khoảng trắng.") {
  return {
    validator(_, value) {
      if (value == null || value === "") return Promise.resolve();
      return String(value).trim().length > 0 ? Promise.resolve() : Promise.reject(new Error(message));
    },
  };
}

export function trimmedLengthRule(min, max, label = "Trường này") {
  return {
    validator(_, value) {
      if (value == null || value === "") return Promise.resolve();
      const length = [...String(value).trim()].length;
      if (length < min) return Promise.reject(new Error(`${label} phải có ít nhất ${min} ký tự.`));
      if (length > max) return Promise.reject(new Error(`${label} không được vượt quá ${max} ký tự.`));
      return Promise.resolve();
    },
  };
}

export function usernameRules(requiredMessage = "Vui lòng nhập tên đăng nhập.") {
  return [
    { required: true, whitespace: true, message: requiredMessage },
    { min: INPUT_LIMITS.USERNAME_MIN, message: `Tên đăng nhập phải có ít nhất ${INPUT_LIMITS.USERNAME_MIN} ký tự.` },
    { max: INPUT_LIMITS.USERNAME_MAX, message: `Tên đăng nhập tối đa ${INPUT_LIMITS.USERNAME_MAX} ký tự.` },
    { pattern: USERNAME_REGEX, message: "Tên đăng nhập chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang và không có dấu cách." },
  ];
}

export function fullNameRules(requiredMessage = "Vui lòng nhập họ và tên.") {
  return [
    { required: true, whitespace: true, message: requiredMessage },
    trimmedLengthRule(INPUT_LIMITS.FULL_NAME_MIN, INPUT_LIMITS.FULL_NAME_MAX, "Họ và tên"),
    safeIdentifierRule("Họ và tên không được chứa thẻ HTML hoặc biểu tượng cảm xúc."),
  ];
}

export function emailRules() {
  return [
    { type: "email", message: "Email không hợp lệ." },
    { max: INPUT_LIMITS.EMAIL_MAX, message: `Email tối đa ${INPUT_LIMITS.EMAIL_MAX} ký tự.` },
  ];
}

export function phoneRules() {
  return [
    notBlankIfPresentRule("Số điện thoại không được chỉ gồm khoảng trắng."),
    {
      validator(_, value) {
        if (value == null || value === "") return Promise.resolve();
        const text = String(value);
        if (!PHONE_REGEX.test(text)) {
          return Promise.reject(new Error("Số điện thoại phải gồm đúng 10 chữ số và không được toàn số 0."));
        }
        return Promise.resolve();
      },
    },
  ];
}

export function unitCodeRules() {
  return [
    { required: true, whitespace: true, message: "Vui lòng nhập mã đơn vị." },
    { max: INPUT_LIMITS.UNIT_CODE_MAX, message: `Mã đơn vị tối đa ${INPUT_LIMITS.UNIT_CODE_MAX} ký tự.` },
    { pattern: UNIT_CODE_REGEX, message: "Mã đơn vị chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang và không có dấu cách." },
  ];
}

export function unitNameRules() {
  return [
    { required: true, whitespace: true, message: "Vui lòng nhập tên đơn vị." },
    trimmedLengthRule(INPUT_LIMITS.UNIT_NAME_MIN, INPUT_LIMITS.UNIT_NAME_MAX, "Tên đơn vị"),
    safeIdentifierRule("Tên đơn vị không được chứa thẻ HTML hoặc biểu tượng cảm xúc."),
  ];
}

export function hexColorRules() {
  return [
    notBlankIfPresentRule("Mã màu không được chỉ gồm khoảng trắng."),
    { pattern: HEX_COLOR_REGEX, message: "Mã màu phải đúng định dạng Hex (ví dụ #2563eb)." },
  ];
}

export function otpOrRecoveryRules(requiredMessage = "Vui lòng nhập mã xác thực hoặc mã khôi phục.") {
  return [
    { required: true, whitespace: true, message: requiredMessage },
    { pattern: OTP_OR_RECOVERY_REGEX, message: "Nhập mã OTP 6 chữ số hoặc mã khôi phục hợp lệ (không có dấu cách)." },
  ];
}

export function loginPasswordRules() {
  return [
    { required: true, whitespace: true, message: "Vui lòng nhập mật khẩu!" },
    { min: INPUT_LIMITS.LOGIN_PASSWORD_MIN, message: `Mật khẩu phải có ít nhất ${INPUT_LIMITS.LOGIN_PASSWORD_MIN} ký tự.` },
    { max: INPUT_LIMITS.LOGIN_PASSWORD_MAX, message: `Mật khẩu không được quá ${INPUT_LIMITS.LOGIN_PASSWORD_MAX} ký tự.` },
  ];
}

export function validateStrongPassword(password, username = "") {
  if (!password || !String(password).trim()) return "Mật khẩu mới là bắt buộc và không được toàn dấu cách.";
  const value = String(password);
  if (/\s/.test(value)) return "Mật khẩu mới không được chứa khoảng trắng.";
  if ([...value].length < INPUT_LIMITS.NEW_PASSWORD_MIN) return `Mật khẩu mới phải có ít nhất ${INPUT_LIMITS.NEW_PASSWORD_MIN} ký tự.`;
  if (utf8ByteLength(value) > INPUT_LIMITS.NEW_PASSWORD_MAX_BYTES) return `Mật khẩu mới không được quá ${INPUT_LIMITS.NEW_PASSWORD_MAX_BYTES} byte UTF-8.`;
  if (!/\p{Lu}/u.test(value) || !/\p{Ll}/u.test(value) || !/[0-9]/.test(value) || !/[^\p{L}\p{N}\s]/u.test(value)) {
    return "Mật khẩu mới phải gồm chữ hoa, chữ thường, chữ số và ký tự đặc biệt.";
  }
  const lowered = value.toLocaleLowerCase();
  const normalizedUser = String(username || "").trim().toLocaleLowerCase();
  if ((normalizedUser.length >= 3 && lowered.includes(normalizedUser)) || COMMON_WEAK_PASSWORDS.has(lowered)) {
    return "Mật khẩu mới không được chứa tên đăng nhập hoặc mật khẩu phổ biến.";
  }
  if (new Set([...value]).size < 6 || /(.)\1{3,}/u.test(value)) {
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

export const PASSWORD_POLICY_DESCRIPTION =
  `Mật khẩu mới tối thiểu ${INPUT_LIMITS.NEW_PASSWORD_MIN} ký tự (tối đa ${INPUT_LIMITS.NEW_PASSWORD_MAX_BYTES} byte), không chứa dấu cách, gồm chữ hoa, chữ thường, chữ số và ký tự đặc biệt, khác tên đăng nhập và mật khẩu cũ.`;
