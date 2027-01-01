import { BadRequestException } from "@nestjs/common";
import { HEX_COLOR_REGEX, INPUT_LIMITS, isSafeIdentifierText } from "../../common/validators/input-rules.js";

type Threshold = { rating: string; minPercent: unknown; minExclusive?: boolean; label?: string; color?: string | null };

/** Kiểm toàn bộ cấu hình trước lưu và trước công bố, không thay đổi cấu hình kỳ cũ */
export function assertRatingThresholds(thresholds: Threshold[]): void {
  const ratings = ["FAIL", "PASS", "GOOD", "EXCELLENT"];
  const fail = (message = "Cần đủ bốn mức khác nhau, FAIL = 0 < PASS < GOOD < EXCELLENT < 100; chỉ EXCELLENT dùng cận loại trừ và mỗi mức phải có nhãn") => {
    throw new BadRequestException({ code: "BUSINESS_RULE_VIOLATION", message });
  };
  if (thresholds.length !== 4 || new Set(thresholds.map((item) => item.rating)).size !== 4) fail();
  let previous = -1;
  for (const rating of ratings) {
    const item = thresholds.find((threshold) => threshold.rating === rating);
    if (!item) return fail();
    const label = item.label?.trim() ?? "";
    const value = Number(item.minPercent);
    if (!label || item.minPercent === null || !Number.isFinite(value) || value < 0 || value >= 100 || value <= previous ||
      Math.abs(value * 100 - Math.round(value * 100)) > 1e-8 ||
      (rating === "FAIL" && value !== 0) || Boolean(item.minExclusive) !== (rating === "EXCELLENT")) fail();
    if ([...label].length > INPUT_LIMITS.THRESHOLD_LABEL_MAX || !isSafeIdentifierText(label)) {
      fail("Nhãn ngưỡng xếp loại tối đa 80 ký tự và không chứa thẻ HTML hoặc biểu tượng cảm xúc");
    }
    if (item.color !== undefined && item.color !== null && item.color !== "" && !HEX_COLOR_REGEX.test(item.color)) {
      fail("Mã màu ngưỡng xếp loại phải đúng định dạng Hex (ví dụ #2563eb)");
    }
    previous = value;
  }
}
