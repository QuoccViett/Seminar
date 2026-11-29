import { Inject, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import ExcelJS from "exceljs";
import { reportDate, reportStatus, type GeneratedReport, type SummaryReportData } from "./report-data.js";
import { reportDateline, reportIdentity, SUMMARY_LAYOUT } from "./report-layout.js";

/** Xuất bảng hành chính có số thật, chuỗi thuần và chú giải nguồn điểm
 * Không tạo công thức từ dữ liệu người dùng nên tên bắt đầu bằng =,+,-,@ vẫn là văn bản
 */
@Injectable()
export class ExcelReportGenerator {
  constructor(@Optional() @Inject(ConfigService) private readonly config?: ConfigService) {}
  /** Dựng XLSX từ snapshot kỳ, giữ điểm chính thức rỗng trước chốt và ghi rõ tổng hiện tại tạm tính
   * Header lặp khi in A4 ngang, màu xếp loại chỉ lấy màu hex hợp lệ từ ngưỡng cấu hình
   * Trường hợp không có hồ sơ vẫn có biểu mẫu và dòng tổng hợp bằng không
   */
  async generateSummary(data: SummaryReportData): Promise<GeneratedReport> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = data.period.createdByName;
    workbook.created = data.period.generatedAt;
    const identity = reportIdentity(this.config);
    const sheet = workbook.addWorksheet("Tổng hợp", {
      pageSetup: { paperSize: 9, orientation: "landscape", scale: SUMMARY_LAYOUT.printScale, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "11:11", horizontalCentered: true, horizontalDpi: 300, verticalDpi: 300, margins: { left: 30 / 25.4, right: 20 / 25.4, top: 20 / 25.4, bottom: 20 / 25.4, header: 10 / 25.4, footer: 10 / 25.4 } },
      properties: { defaultRowHeight: SUMMARY_LAYOUT.defaultRowHeight },
      views: [{ state: "frozen", ySplit: 11, showGridLines: false }],
      headerFooter: { differentFirst: true, firstHeader: "", oddHeader: '&C&"Times New Roman,Regular"&13&P' },
    });
    sheet.mergeCells("A1:E1"); sheet.mergeCells("F1:L1"); sheet.mergeCells("F2:L2"); sheet.mergeCells("F3:L3");
    sheet.getCell("A1").value = identity.authority.toLocaleUpperCase("vi-VN");
    sheet.getCell("F1").value = "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM";
    sheet.getCell("F2").value = "Độc lập - Tự do - Hạnh phúc";
    sheet.getCell("F3").value = reportDateline(data.period.generatedAt, identity.location);
    sheet.getRow(4).height = SUMMARY_LAYOUT.topSpacerHeight;
    sheet.addRows([
      ["BẢNG TỔNG HỢP KẾT QUẢ THI ĐUA CÁC ĐƠN VỊ"],
      [`Kỳ: ${data.period.name} — Năm: ${data.period.year}`],
      [`Tổng điểm tối đa: ${data.period.maxTotalScore}`],
      [`Xuất lúc: ${reportDate(data.period.generatedAt)} (giờ Việt Nam) — Người xuất: ${data.period.createdByName}`],
      ["Điểm thẩm định hiện tại là TẠM TÍNH; cột chính thức chỉ có dữ liệu sau khi chốt"], [],
      ["STT", "Mã đơn vị", "Tên đơn vị", "Trạng thái", "Điểm tự chấm", "Thẩm định hiện tại (tạm tính)", "Điểm chính thức", "Tỷ lệ chính thức (%)", "Xếp loại chính thức", "Thời điểm nộp (VN)", "Thời điểm chốt (VN)", "Ghi chú"],
    ]);
    for (let index = 5; index <= 9; index++) sheet.mergeCells(index, 1, index, 12);
    [5, 14, 23, 14, 10, 12, 11, 11, 16, 19, 19, 18].forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
    for (const [index, item] of data.rows.entries()) {
      const row = sheet.addRow([index + 1, item.unitCode, item.unitName, reportStatus(item.evaluationStatus), item.selfTotal, item.currentTotal, item.finalScore, item.finalPercent, item.ratingLabel, item.submittedAt ? reportDate(item.submittedAt) : null, item.finalizedAt ? reportDate(item.finalizedAt) : null, item.evaluationStatus === "FINALIZED" ? "Đã chốt" : "CHƯA CHỐT — TẠM TÍNH"]);
      if (item.ratingColor && /^#[0-9a-f]{6}$/i.test(item.ratingColor)) {
        const tint = item.ratingColor.slice(1).match(/../g)!.map((value) => Math.round(255 + (parseInt(value, 16) - 255) * 0.12).toString(16).padStart(2, "0")).join("").toUpperCase();
        row.getCell(9).fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${tint}` } };
      }
    }
    // Mẫu người dùng chỉ tổng hợp số hồ sơ, không cộng dồn điểm giữa các đơn vị.
    sheet.addRow(["", "", "TỔNG HỢP", `${data.rows.length} hồ sơ`, null, null, null, null, null, null, null, `${data.rows.filter((item) => item.evaluationStatus === "FINALIZED").length} hồ sơ đã chốt`]);
    for (let col = 5; col <= 8; col++) sheet.getColumn(col).numFmt = "0.00";
    sheet.eachRow((row, index) => {
      row.font = { name: "Times New Roman", size: index === 5 ? 14 : index <= 3 ? 13 : 11, bold: index === 1 || index === 2 || index === 5 || index === 11 || index === sheet.rowCount };
      row.alignment = { horizontal: index >= 11 ? "center" : "left", vertical: "middle", wrapText: true };
      if (index >= 11) row.eachCell({ includeEmpty: true }, (cell) => { cell.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } }; });
      if (index > 11) {
        let lines = 1;
        row.eachCell((cell, col) => { lines = Math.max(lines, Math.ceil(String(cell.value ?? "").length / Math.max(1, (sheet.getColumn(col).width ?? 10) - 2))); });
        row.height = index === sheet.rowCount ? SUMMARY_LAYOUT.totalRowHeight : Math.max(SUMMARY_LAYOUT.dataRowHeight, lines * 15 + 7.95);
      }
    });
    for (const name of ["A1", "F1", "F2", "F3", "A5"]) sheet.getCell(name).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    for (let index = 6; index <= 9; index++) sheet.getCell(`A${index}`).alignment = { horizontal: "left", vertical: "middle", wrapText: true, indent: 1 };
    sheet.getRow(1).height = 30; sheet.getRow(2).height = 24; sheet.getRow(3).height = 24;
    sheet.getCell("F2").font = { name: "Times New Roman", size: 13, bold: true, underline: "single" };
    sheet.getCell("F3").font = { name: "Times New Roman", size: 13, italic: true };
    sheet.getRow(5).height = SUMMARY_LAYOUT.titleHeight;
    for (const index of [6, 7, 9]) sheet.getRow(index).height = SUMMARY_LAYOUT.metadataHeight;
    sheet.getRow(8).height = SUMMARY_LAYOUT.generatedAtHeight;
    sheet.getRow(10).height = SUMMARY_LAYOUT.beforeTableHeight;
    sheet.getRow(11).height = SUMMARY_LAYOUT.tableHeaderHeight;
    sheet.getRow(11).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    sheet.getRow(11).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEDED" } };
    sheet.getRow(sheet.rowCount).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF2F2F2" } };
    sheet.autoFilter = { from: "A11", to: `L${Math.max(11, data.rows.length + 11)}` };
    sheet.addRow([]).height = SUMMARY_LAYOUT.afterTableHeight;
    const confirmation = sheet.addRow([]);
    sheet.mergeCells(confirmation.number, 1, confirmation.number, 12);
    confirmation.font = { name: "Times New Roman", size: 12, bold: true }; confirmation.height = SUMMARY_LAYOUT.beforeSignatureHeight;
    confirmation.alignment = { horizontal: "left", vertical: "middle", indent: 1 };
    const signature = sheet.addRow(["ĐẠI DIỆN ĐƠN VỊ", "", "", "", "", "", "BAN THANH NIÊN"]);
    const hint = sheet.addRow(["(Ký, ghi rõ họ tên)", "", "", "", "", "", "(Ký, ghi rõ họ tên)"]);
    for (const row of [signature, hint]) {
      sheet.mergeCells(row.number, 1, row.number, 6);
      sheet.mergeCells(row.number, 7, row.number, 12);
      row.font = { name: "Times New Roman", size: 12, bold: row === signature, italic: row === hint };
      row.getCell(1).alignment = { horizontal: "center", vertical: "middle" };
      row.getCell(7).alignment = { horizontal: "center", vertical: "middle" };
      row.height = SUMMARY_LAYOUT.signatureHeight;
    }
    sheet.addRow([]).height = SUMMARY_LAYOUT.signingSpaceHeight;
    sheet.pageSetup.printArea = `A1:L${sheet.rowCount}`;
    const notes = workbook.addWorksheet("Chú giải");
    notes.properties.defaultRowHeight = SUMMARY_LAYOUT.defaultRowHeight;
    notes.columns = [{ width: 34 }, { width: 100 }];
    notes.addRows([["CHÚ GIẢI BÁO CÁO"], ["Kỳ", data.period.name], ["Người xuất", data.period.createdByName], ["Thời gian Việt Nam", reportDate(data.period.generatedAt)], ["Điểm tối đa", data.period.maxTotalScore], ["Tổng hiện tại", "Mỗi tiêu chí lá dùng điểm thẩm định nếu đã có, nếu chưa thì dùng tự chấm; không cộng điểm nhóm"], ["Chính thức", "Chỉ hiển thị khi hồ sơ FINALIZED, các hồ sơ còn lại là CHƯA CHỐT — TẠM TÍNH"], ["Mã loại", "Nhãn cấu hình theo kỳ"], ...data.period.thresholds.map((item) => [item.rating, `${item.label}: ${item.minExclusive ? ">" : ">="} ${item.minPercent}%`])]);
    notes.eachRow((row) => {
      row.font = { name: "Times New Roman", size: 11 }; row.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      let lines = 1;
      row.eachCell((cell, col) => { lines = Math.max(lines, Math.ceil(String(cell.value ?? "").length / Math.max(1, (notes.getColumn(col).width ?? 10) - 2))); });
      row.height = lines * SUMMARY_LAYOUT.notesRowHeight;
    });
    return { buffer: Buffer.from(await workbook.xlsx.writeBuffer()), contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", extension: "xlsx" };
  }
}
