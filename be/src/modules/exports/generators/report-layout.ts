import type { ConfigService } from "@nestjs/config";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const mmToPoints = (mm: number) => mm * 72 / 25.4;
export const mmToTwips = (mm: number) => Math.round(mmToPoints(mm) * 20);

export const REPORT_LAYOUT = {
  pageWidth: mmToPoints(210), pageHeight: mmToPoints(297),
  margins: { top: mmToPoints(20), bottom: mmToPoints(20), left: mmToPoints(30), right: mmToPoints(20) },
  bodySize: 13, tableSize: 11, titleSize: 14, bodyInsetMm: 10,
  // Các thông số danh sách và khoảng trống lấy từ file Word người dùng chỉnh ngày 30/11/2026.
  listTextInsetMm: 12.7, evidenceTextInsetMm: 19.05, listHangingMm: 6.35, signatureBlankLines: 3,
  scoreColumnRatios: [0.10, 0.34, 0.12, 0.13, 0.15, 0.16],
  nation: "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM",
  motto: "Độc lập - Tự do - Hạnh phúc",
} as const;

/** Chiều cao và căn lề theo file Excel mẫu, không chứa dữ liệu hồ sơ của mẫu. */
export const SUMMARY_LAYOUT = {
  printScale: 72, defaultRowHeight: 14.4, notesRowHeight: 13.8, topSpacerHeight: 10.05, titleHeight: 31.95,
  metadataHeight: 30, generatedAtHeight: 30.6, beforeTableHeight: 9, tableHeaderHeight: 39,
  dataRowHeight: 37.95, totalRowHeight: 28.05, afterTableHeight: 16.05,
  beforeSignatureHeight: 24, signatureHeight: 24, signingSpaceHeight: 64.95,
} as const;

/** Danh tính cơ quan dùng cấu hình triển khai; không tự đặt số văn bản hoặc địa danh. */
export function reportIdentity(config?: Pick<ConfigService, "get">) {
  return {
    authority: config?.get<string>("REPORT_EXPORT_AUTHORITY")?.trim() || "BAN THANH NIÊN CATP",
    location: config?.get<string>("REPORT_EXPORT_LOCATION")?.trim() || "",
  };
}

/** Ngày lập theo lịch Việt Nam, kể cả khi UTC đang thuộc ngày trước đó. */
export function reportDateline(date: Date, location = ""): string {
  const parts = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric" }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)!.value;
  return `${location ? `${location}, ` : ""}ngày ${part("day")} tháng ${part("month")} năm ${part("year")}`;
}

/** Nhúng Times New Roman do môi trường cung cấp; dùng Tinos tương thích khi máy chủ không có Times. */
export function reportPdfFonts(config: Pick<ConfigService, "get">) {
  const system = "C:/Windows/Fonts/";
  const bundled = (name: string) => fileURLToPath(new URL(`../../../../assets/fonts/${name}`, import.meta.url));
  const defaults = existsSync(`${system}times.ttf`) && existsSync(`${system}timesbd.ttf`) && existsSync(`${system}timesi.ttf`)
    ? { regular: `${system}times.ttf`, bold: `${system}timesbd.ttf`, italic: `${system}timesi.ttf` }
    : { regular: bundled("Tinos-Regular.ttf"), bold: bundled("Tinos-Bold.ttf"), italic: bundled("Tinos-Italic.ttf") };
  return {
    regular: config.get<string>("REPORT_EXPORT_FONT_PATH") || defaults.regular,
    bold: config.get<string>("REPORT_EXPORT_FONT_BOLD_PATH") || defaults.bold,
    italic: config.get<string>("REPORT_EXPORT_FONT_ITALIC_PATH") || defaults.italic,
  };
}
