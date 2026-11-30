import { UNIT_TYPE_LABELS } from "./displayLabels";

const IMPORT_FIELDS = ["unitCode", "unitName", "unitType", "username", "fullName", "email", "phone"];

/** Sinh bản nháp để quản trị viên tải về sửa; không chứa mật khẩu hoặc tạo tài khoản. */
export function generateAccountRows({ quantity, startNumber, prefix, namePrefix, unitType }) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100 || !Number.isInteger(startNumber) || startNumber < 1 || startNumber > 999999) {
    throw new Error("Số lượng phải từ 1 đến 100 và số bắt đầu phải từ 1 đến 999999.");
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,39}$/.test(prefix ?? "") || !namePrefix?.trim() || namePrefix.trim().length > 150 || !Object.hasOwn(UNIT_TYPE_LABELS, unitType)) {
    throw new Error("Kiểm tra lại tiền tố và loại đơn vị trước khi tạo bản xem trước.");
  }
  return Array.from({ length: quantity }, (_, index) => {
    const suffix = String(startNumber + index).padStart(2, "0");
    const name = `${namePrefix.trim()} ${suffix}`;
    return { rowNumber: index + 2, unitCode: `${prefix.toUpperCase()}${suffix}`, unitName: name, unitType, username: `${prefix.toLowerCase()}${suffix}`, fullName: name, email: "", phone: "" };
  });
}

/** Điền bản nháp vào workbook mẫu server để giữ đúng cột và định dạng parser. */
export async function fillAccountImportTemplate(template, rows) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await template.arrayBuffer());
  const sheet = workbook.worksheets[0];
  if (!sheet || workbook.worksheets.length !== 1 || sheet.getRow(1).cellCount !== IMPORT_FIELDS.length || IMPORT_FIELDS.some((field, index) => sheet.getRow(1).getCell(index + 1).value !== field)) {
    throw new Error("Tệp mẫu chưa đúng định dạng nhập tài khoản. Vui lòng thử tải lại.");
  }
  if (sheet.rowCount > 1) sheet.spliceRows(2, sheet.rowCount - 1);
  rows.forEach((row) => {
    const excelRow = sheet.addRow(IMPORT_FIELDS.map((field) => row[field] ?? ""));
    excelRow.eachCell({ includeEmpty: true }, (cell) => { cell.numFmt = "@"; });
  });
  return new Blob([await workbook.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
