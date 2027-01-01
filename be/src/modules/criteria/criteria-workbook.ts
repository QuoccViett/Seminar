import { UnprocessableEntityException } from "@nestjs/common";
import ExcelJS from "exceljs";
import { Prisma } from "../../generated/prisma/client.js";
import { inspectXlsxArchive } from "../../common/services/xlsx-archive.js";
import { CRITERION_CODE_REGEX, INPUT_LIMITS, isSafeIdentifierText } from "../../common/validators/input-rules.js";

export const CRITERIA_HEADERS = ["Mã tiêu chí", "Tên tiêu chí", "Điểm tối đa", "Thứ tự", "Mô tả", "Hướng dẫn minh chứng"];
export type CriteriaImportRow = {
  rowNumber: number; code: string; name: string; maxScore: number; parentCode: string;
  sortOrder: number; description: string; evidenceRequirement: string;
  allowText: boolean; allowFile: boolean; allowLink: boolean; evidenceRequired: boolean;
  errors: string[];
};
type ExistingCriterion = { id: string; code: string; parentId: string | null; maxScore: Prisma.Decimal };
export type CriteriaSpreadsheet = { buffer: Buffer; size: number; originalname: string };
function invalid(message: string) {
  return new UnprocessableEntityException({ code: "INVALID_CRITERIA_IMPORT", message });
}

/** Một danh sách phẳng; chỉ cấu hình tiêu chí, không nhập điểm riêng của đơn vị. */
export async function createCriteriaTemplate(maxTotalScore = 300) {
  const count = Math.min(1000, Math.max(1, Math.round(maxTotalScore / 10)));
  const sampleCents = Math.round(Math.min(maxTotalScore, count * 15) * 100);
  const baseCents = Math.floor(sampleCents / count);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("TieuChi", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.addRow(CRITERIA_HEADERS);
  const notes = [
    "Bắt buộc. Mã duy nhất trong kỳ, nhập dưới dạng văn bản.",
    "Bắt buộc. Thay nội dung minh họa bằng tiêu chí thực tế của kỳ.",
    `Bắt buộc. Từ 5 đến 15 điểm, tối đa 2 chữ số thập phân. Tổng cả kỳ bằng ${maxTotalScore} trước khi công bố.`,
    "Không bắt buộc. Số nguyên; để trống lấy thứ tự dòng.",
    "Không bắt buộc. Nội dung chi tiết để đơn vị đối chiếu khi chấm.",
    "Không bắt buộc. Hướng dẫn diễn giải, ảnh, PDF, Word hoặc link. Minh chứng không bắt buộc khi nộp.",
  ];
  CRITERIA_HEADERS.forEach((_, i) => {
    sheet.getCell(1, i + 1).note = notes[i]!;
    sheet.getColumn(i + 1).width = [19, 70, 18, 15, 55, 65][i]!;
  });
  for (let i = 1; i <= count; i++) {
    const score = (baseCents + (i <= sampleCents % count ? 1 : 0)) / 100;
    sheet.addRow([`TC${String(i).padStart(2, "0")}`, `Tiêu chí ${i} — thay bằng nội dung của kỳ đánh giá`, score, i, "", ""]);
    sheet.getCell(i + 1, 3).dataValidation = {
      type: "decimal", operator: "between", formulae: [5, 15], allowBlank: false,
      showErrorMessage: true, errorTitle: "Điểm tối đa không hợp lệ", error: "Nhập điểm từ 5 đến 15.",
    };
  }
  sheet.getColumn(1).numFmt = "@";
  sheet.getColumn(3).numFmt = "General";
  sheet.autoFilter = { from: "A1", to: "F1" };
  const guide = workbook.addWorksheet("HuongDan");
  guide.columns = [{ width: 30 }, { width: 110 }];
  guide.addRows([
    ["Nội dung", "Hướng dẫn"],
    ["Tổng điểm của kỳ", `${maxTotalScore} điểm, theo cấu hình Admin đã lưu. Có thể chỉnh tổng điểm trong thông tin kỳ khi chưa công bố.`],
    ["Mẫu minh họa", `${count} tiêu chí, tổng ${sampleCents / 100} điểm. Thay tên/nội dung theo kỳ; thêm hoặc xóa dòng để đủ ${maxTotalScore} điểm. Không phân nhóm A/B hoặc tiêu chí cha.`],
    ["Cột bắt buộc", "Mã tiêu chí, Tên tiêu chí, Điểm tối đa. Giữ nguyên tiêu đề. Mỗi tiêu chí từ 5 đến 15 điểm; mã không trùng với mã đã có trong kỳ."],
    ["Cột tùy chọn", "Thứ tự, Mô tả, Hướng dẫn minh chứng. Không điền công thức, điểm tự chấm, điểm admin hoặc dữ liệu riêng của đơn vị vào tệp này."],
    ["Điểm và minh chứng", "Hồ sơ đơn vị bắt đầu với điểm 0. Đơn vị nhập điểm, diễn giải có định dạng, nhiều tệp JPG/PNG/PDF/Word và link trên website. Minh chứng mặc định không bắt buộc."],
    ["Thẩm định", "Admin xem hồ sơ, preview minh chứng và chấm ngay trên web. Điểm admin hiển thị mặc định bằng điểm tự chấm; đổi điểm phải ghi lý do."],
    ["Nhập vào kỳ", `Chỉ thêm tiêu chí mới vào kỳ chưa công bố. Xem trước và sửa lỗi trước khi xác nhận. Có thể nhập từng phần; tổng điểm toàn kỳ phải bằng ${maxTotalScore} trước khi công bố.`],
    ["Giới hạn tệp", "Tối đa 1.000 dòng, 5 MB. Chỉ có sheet TieuChi và tùy chọn HuongDan. Không gộp ô hoặc thêm cột ngoài mẫu."],
  ]);
  for (const page of [sheet, guide]) page.eachRow((row, index) => {
    row.alignment = { vertical: "top", wrapText: true };
    row.height = index === 1 ? 32 : page === guide ? 66 : 38;
    if (index === 1) {
      row.font = { bold: true, color: { argb: "FF000000" } };
    }
  });
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function parseCriteriaWorkbook(file: CriteriaSpreadsheet): Promise<CriteriaImportRow[]> {
  if (!file?.buffer?.length || file.size > 5 * 1024 * 1024 || file.buffer.length > 5 * 1024 * 1024 || !/\.xlsx$/i.test(file.originalname)) {
    throw invalid("Chọn tệp .xlsx không rỗng, dung lượng tối đa 5 MB.");
  }
  inspectXlsxArchive(file.buffer);
  const workbook = new ExcelJS.Workbook();
  try { await workbook.xlsx.load(file.buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]); }
  catch { throw invalid("Không thể đọc tệp Excel. Vui lòng tải và điền theo mẫu tiêu chí."); }
  const sheet = workbook.getWorksheet("TieuChi");
  if (!sheet || workbook.worksheets.some((item) => !["TieuChi", "HuongDan"].includes(item.name))) {
    throw invalid("Tệp phải có trang TieuChi theo mẫu; chỉ được kèm thêm trang HuongDan.");
  }
  if (sheet.rowCount > 1001) throw invalid("Chỉ được nhập tối đa 1.000 dòng tiêu chí mỗi lần.");
  if (sheet.model.merges?.length) throw invalid("Không gộp ô trong trang TieuChi. Vui lòng điền từng dòng theo mẫu.");
  if (sheet.getRow(1).cellCount !== CRITERIA_HEADERS.length || CRITERIA_HEADERS.some((header, i) => sheet.getRow(1).getCell(i + 1).value !== header)) {
    throw invalid("Tiêu đề cột không đúng mẫu. Vui lòng tải mẫu Excel tiêu chí và điền lại.");
  }
  const rows: CriteriaImportRow[] = [];
  sheet.eachRow((excelRow, rowNumber) => {
    if (rowNumber === 1) return;
    const errors: string[] = [];
    if (excelRow.cellCount > CRITERIA_HEADERS.length) errors.push("Có cột ngoài mẫu cho phép.");
    const values = CRITERIA_HEADERS.map((header, index) => {
      const value = excelRow.getCell(index + 1).value;
      if (value == null) return "";
      if (typeof value === "string" || typeof value === "number") return String(value).trim();
      errors.push(`${header}: chỉ nhập giá trị trực tiếp, không dùng công thức hoặc đối tượng.`);
      return "";
    });
    if (values.every((value) => !value) && !errors.length) return;
    const number = (i: number, fallback?: number) => {
      const value = values[i]!;
      if (!value && fallback !== undefined) return fallback;
      if (!/^-?\d+(?:[.,]\d+)?$/.test(value)) { errors.push(`${CRITERIA_HEADERS[i]} phải là số.`); return 0; }
      const parsed = Number(value.replace(",", "."));
      if (!Number.isFinite(parsed)) { errors.push(`${CRITERIA_HEADERS[i]} vượt phạm vi số cho phép.`); return 0; }
      return parsed;
    };
    const row: CriteriaImportRow = { rowNumber, code: values[0]!, name: values[1]!, maxScore: number(2), parentCode: "",
      sortOrder: number(3, rowNumber - 1), description: values[4]!, evidenceRequirement: values[5]!,
      allowText: true, allowFile: true, allowLink: true, evidenceRequired: false, errors };
    if (!row.code || !row.name) errors.push("Mã và tên tiêu chí không được để trống.");
    if (row.code && !CRITERION_CODE_REGEX.test(row.code)) errors.push("Mã tiêu chí tối đa 32 ký tự, chỉ gồm chữ không dấu, số, dấu chấm, gạch ngang, gạch dưới hoặc gạch chéo.");
    if (row.name && ([...row.name].length > INPUT_LIMITS.CRITERION_NAME_MAX || !isSafeIdentifierText(row.name))) errors.push("Tên tiêu chí tối đa 255 ký tự và không chứa thẻ HTML hoặc biểu tượng cảm xúc.");
    if (row.description && ([...row.description].length > INPUT_LIMITS.CRITERION_DESC_MAX || !isSafeIdentifierText(row.description, true))) errors.push("Mô tả tối đa 2000 ký tự và không chứa thẻ HTML hoặc biểu tượng cảm xúc.");
    if (row.evidenceRequirement && ([...row.evidenceRequirement].length > INPUT_LIMITS.CRITERION_EVIDENCE_MAX || !isSafeIdentifierText(row.evidenceRequirement, true))) errors.push("Hướng dẫn minh chứng tối đa 500 ký tự và không chứa thẻ HTML hoặc biểu tượng cảm xúc.");
    if (row.maxScore < 5 || row.maxScore > 15 || !new Prisma.Decimal(row.maxScore).times(100).isInteger()) errors.push("Điểm tối đa phải từ 5 đến 15 và có tối đa 2 chữ số thập phân.");
    if (!Number.isSafeInteger(row.sortOrder) || row.sortOrder < INPUT_LIMITS.SORT_ORDER_MIN || row.sortOrder > INPUT_LIMITS.SORT_ORDER_MAX) errors.push("Thứ tự phải là số nguyên từ 0 đến 100000.");
    if (values.some((value) => value.length > 10000)) errors.push("Nội dung mỗi ô không được vượt quá 10.000 ký tự.");
    rows.push(row);
  });
  if (!rows.length) throw invalid("Tệp Excel chưa có dòng tiêu chí nào.");
  return rows;
}

/** Kiểm lại trong transaction xác nhận; cho nhập từng phần trước khi công bố. */
export function validateCriteriaImport(rows: CriteriaImportRow[], existing: ExistingCriterion[], maxTotalScore: Prisma.Decimal) {
  const codes = new Set(existing.map((row) => row.code));
  const counts = new Map<string, number>();
  rows.forEach((row) => counts.set(row.code, (counts.get(row.code) ?? 0) + 1));
  const total = existing.filter((row) => !row.parentId).reduce((sum, row) => sum.plus(row.maxScore), new Prisma.Decimal(0))
    .plus(rows.reduce((sum, row) => sum.plus(row.maxScore), new Prisma.Decimal(0)));
  rows.forEach((row) => {
    if (codes.has(row.code) || counts.get(row.code)! > 1) row.errors.push("Mã tiêu chí bị trùng trong tệp hoặc đã có trong kỳ.");
    if (row.parentCode) row.errors.push("Danh sách tiêu chí không phân nhóm cha/con.");
    if (existing.some((item) => item.parentId)) row.errors.push("Kỳ đang có tiêu chí cha/con. Cần xóa cấu hình cũ trước khi nhập danh sách phẳng.");
    if (total.gt(maxTotalScore)) row.errors.push(`Tổng điểm tối đa của tiêu chí có sẵn và tiêu chí nhập vượt ${maxTotalScore.toString()}.`);
  });
  return { rows, totalRows: rows.length, validRows: rows.filter((row) => !row.errors.length).length,
    invalidRows: rows.filter((row) => row.errors.length).length, totalMaxScore: total.toNumber(), periodMaxScore: maxTotalScore.toNumber(), remainingScore: Prisma.Decimal.max(0, maxTotalScore.minus(total)).toNumber() };
}
