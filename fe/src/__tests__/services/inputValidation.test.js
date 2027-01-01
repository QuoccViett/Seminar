import { describe, expect, test } from "vitest";
import {
  CRITERION_CODE_REGEX,
  HEX_COLOR_REGEX,
  OTP_OR_RECOVERY_REGEX,
  PHONE_REGEX,
  UNIT_CODE_REGEX,
  USERNAME_REGEX,
  isSafeIdentifierText,
  isSafePlainText,
  validateStrongPassword,
} from "../../services/inputValidation";
import { DASHBOARD_STATUS_OPTIONS } from "../../pages/admin/dashboardPresentation";

describe("inputValidation rules (VAL-01..VAL-09, VAL-C01..C06, ADM-03, SEC-L05)", () => {
  test("PHONE_REGEX yêu cầu đúng 10 chữ số và chặn dãy toàn số 0", () => {
    expect(PHONE_REGEX.test("0901234567")).toBe(true);
    expect(PHONE_REGEX.test("012345672")).toBe(false);
    expect(PHONE_REGEX.test("000000000")).toBe(false);
    expect(PHONE_REGEX.test("0000000000")).toBe(false);
    expect(PHONE_REGEX.test("+84901234567")).toBe(false);
    expect(PHONE_REGEX.test("09012345678")).toBe(false);
  });

  test("USERNAME_REGEX, UNIT_CODE_REGEX, CRITERION_CODE_REGEX chặn dấu cách, ký tự đặc biệt và HTML/SQL", () => {
    expect(USERNAME_REGEX.test("demo-admin1")).toBe(true);
    for (const bad of [" testqa_sp ", "user name", "a", "nguyễn văn a", "!@#$%^&*()", "' OR '1'='1", "<script>alert(1)</script>", "abc@"]) {
      expect(USERNAME_REGEX.test(bad)).toBe(false);
    }
    expect(UNIT_CODE_REGEX.test("QA_TEST-01")).toBe(true);
    expect(UNIT_CODE_REGEX.test(" QA_TEST ")).toBe(false);
    expect(UNIT_CODE_REGEX.test("!@#$%^&*()")).toBe(false);
    expect(CRITERION_CODE_REGEX.test("1.1")).toBe(true);
    expect(CRITERION_CODE_REGEX.test("TC-01/A")).toBe(true);
    expect(CRITERION_CODE_REGEX.test("a".repeat(300))).toBe(false);
    expect(CRITERION_CODE_REGEX.test("   ")).toBe(false);
  });

  test("HEX_COLOR_REGEX và OTP_OR_RECOVERY_REGEX kiểm tra đúng định dạng", () => {
    expect(HEX_COLOR_REGEX.test("#2563eb")).toBe(true);
    expect(HEX_COLOR_REGEX.test("#fff")).toBe(true);
    expect(HEX_COLOR_REGEX.test("not-a-color")).toBe(false);
    expect(OTP_OR_RECOVERY_REGEX.test("123456")).toBe(true);
    expect(OTP_OR_RECOVERY_REGEX.test("ABCDEFGHIJKLmnopqrst12")).toBe(true);
    for (const bad of ["   ", "abc", "12", "1234567890", "-123456", "123 456"]) {
      expect(OTP_OR_RECOVERY_REGEX.test(bad)).toBe(false);
    }
  });

  test("isSafeIdentifierText và isSafePlainText chặn thẻ HTML và biểu tượng cảm xúc", () => {
    expect(isSafeIdentifierText("Đơn vị Công an quận 1")).toBe(true);
    expect(isSafeIdentifierText("😀🔥")).toBe(false);
    expect(isSafeIdentifierText("<script>alert(1)</script>")).toBe(false);
    expect(isSafePlainText("Trừ 2 điểm vì điểm < 5")).toBe(true);
    expect(isSafePlainText("<script>alert(1)</script>")).toBe(false);
  });

  test("validateStrongPassword cưỡng chế 12 ký tự, hoa/thường/số/đặc biệt và không có dấu cách", () => {
    expect(validateStrongPassword("Str0ng#Pass!2027", "admin")).toBeNull();
    expect(validateStrongPassword("        ", "admin")).not.toBeNull();
    expect(validateStrongPassword(" Abc123456!@ ", "admin")).not.toBeNull();
    expect(validateStrongPassword("Abc 123456!@", "admin")).not.toBeNull();
    expect(validateStrongPassword("Abc123!@", "admin")).not.toBeNull();
    expect(validateStrongPassword("a".repeat(300), "admin")).not.toBeNull();
  });

  test("DASHBOARD_STATUS_OPTIONS có mục Tất cả trạng thái và không trùng Được yêu cầu bổ sung (ADM-01, ADM-02)", () => {
    expect(DASHBOARD_STATUS_OPTIONS[0]).toEqual({ value: "", label: "Tất cả trạng thái" });
    const supplementOptions = DASHBOARD_STATUS_OPTIONS.filter((opt) => opt.label === "Được yêu cầu bổ sung");
    expect(supplementOptions).toHaveLength(1);
    expect(new Set(DASHBOARD_STATUS_OPTIONS.map((opt) => opt.label)).size).toBe(DASHBOARD_STATUS_OPTIONS.length);
  });
});
