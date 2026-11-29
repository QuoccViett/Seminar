import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import PDFDocument from "pdfkit";
import { APPRAISAL_SCORE_HEADERS, appraisalScoreCells, appraisalSections, reportDate, reportFeedbackType, reportStatus, scoreDetails, type AppraisalReportData, type GeneratedReport } from "./report-data.js";
import { mmToPoints, REPORT_LAYOUT, reportDateline, reportIdentity, reportPdfFonts } from "./report-layout.js";

/** Tạo PDF A4 với font serif Unicode nhúng, bố cục thống nhất với biên bản Word.
 * Dùng bố cục dòng chảy A4 để nội dung minh chứng hoặc nhận xét dài tự ngắt trang
 */
@Injectable()
export class PdfReportGenerator {
  /** Nhận cấu hình font thay thế tùy chọn, mặc định luôn dùng font Unicode được đóng gói */
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  /** Ghi trọn biên bản theo snapshot, nhóm không được tính điểm và chữ ký để trống
   * Lắng nghe lỗi stream trước khi render để lỗi font hoặc ghi PDF không làm request treo
   */
  async generateAppraisal(data: AppraisalReportData): Promise<GeneratedReport> {
    const doc = new PDFDocument({ size: "A4", margins: { ...REPORT_LAYOUT.margins }, bufferPages: true, info: { Title: "BIÊN BẢN THẨM ĐỊNH KẾT QUẢ THI ĐUA", Author: data.period.createdByName } });
    const chunks: Buffer[] = [];
    const finished = new Promise<Buffer>((resolve, reject) => {
      doc.on("data", (chunk: Buffer) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);
    });
    try {
      const fonts = reportPdfFonts(this.config);
      doc.registerFont("Report", fonts.regular); doc.registerFont("ReportBold", fonts.bold); doc.registerFont("ReportItalic", fonts.italic);
      this.letterhead(doc, data);
      doc.font("ReportBold").fontSize(14).text("BIÊN BẢN", { align: "center" });
      doc.moveDown(0.3).text("THẨM ĐỊNH KẾT QUẢ THI ĐUA", { align: "center" });
      doc.moveDown(0.5);
      const sections = appraisalSections(data);
      doc.font(data.evaluation.status === "FINALIZED" ? "ReportBold" : "ReportItalic").fontSize(13).text(sections.heading[0], { align: "center" });
      doc.moveDown(0.5);
      this.heading(doc, "I. THÔNG TIN CHUNG");
      for (const line of sections.heading.slice(1)) this.line(doc, line);
      this.heading(doc, "II. KẾT QUẢ THẨM ĐỊNH");
      this.scoreTable(doc, data);
      this.heading(doc, "III. DIỄN GIẢI VÀ MINH CHỨNG");
      for (const score of data.scores) {
        this.heading(doc, `${score.code} — ${score.name}`, 13, 5 + Math.min(score.depth, 3) * 3);
        if (!score.isGroup) {
          for (const line of scoreDetails(score)) {
            if (line.startsWith("Minh chứng")) this.bullet(doc, line, REPORT_LAYOUT.evidenceTextInsetMm);
            else this.line(doc, line, REPORT_LAYOUT.bodyInsetMm + Math.min(score.depth, 3) * 3);
          }
        }
      }
      this.heading(doc, "IV. TỔNG KẾT VÀ LỊCH BỔ SUNG");
      for (const line of sections.conclusion) this.line(doc, line);
      this.heading(doc, "V. LỊCH SỬ HỒ SƠ");
      if (!data.histories.length) this.line(doc, "Chưa có lịch sử chuyển trạng thái");
      for (const history of data.histories) this.bullet(doc, `${reportDate(history.createdAt)} — ${history.actorName}: ${reportStatus(history.fromStatus)} → ${reportStatus(history.toStatus)}; ${history.comment ?? "Không có ghi chú"}`);
      this.heading(doc, "VI. NHẬN XÉT VÀ PHẢN HỒI");
      if (!data.feedbacks.length) this.line(doc, "Chưa có phản hồi");
      for (const feedback of data.feedbacks) this.bullet(doc, `${reportDate(feedback.createdAt)} — ${feedback.authorName} (${reportFeedbackType(feedback.type)}): ${feedback.content}`);
      this.signatures(doc);
      this.pageNumbers(doc);
      doc.end();
    } catch {
      // Hủy stream bằng lỗi dự án để font hoặc thư viện không lộ đường dẫn vào tầng HTTP
      doc.destroy(new Error("Không thể tạo nội dung PDF tiếng Việt"));
    }
    return { buffer: await finished, contentType: "application/pdf", extension: "pdf" };
  }

  private letterhead(doc: PDFKit.PDFDocument, data: AppraisalReportData): void {
    const identity = reportIdentity(this.config);
    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const rightX = left + width * 0.37;
    const rightWidth = width * 0.63;
    const top = doc.y;
    doc.font("ReportBold").fontSize(12);
    const authorityHeight = doc.heightOfString(identity.authority.toLocaleUpperCase("vi-VN"), { width: width * 0.37 - 10 });
    doc.text(identity.authority.toLocaleUpperCase("vi-VN"), left, top, { width: width * 0.37 - 10, align: "center" });
    doc.text(REPORT_LAYOUT.nation, rightX, top, { width: rightWidth, align: "center" });
    const mottoTop = doc.y + 4;
    doc.fontSize(13).text(REPORT_LAYOUT.motto, rightX, mottoTop, { width: rightWidth, align: "center" });
    const lineY = doc.y + 3;
    const lineWidth = doc.widthOfString(REPORT_LAYOUT.motto);
    doc.lineWidth(0.5).moveTo(rightX + (rightWidth - lineWidth) / 2, lineY).lineTo(rightX + (rightWidth + lineWidth) / 2, lineY).stroke();
    doc.font("ReportItalic").text(reportDateline(data.period.generatedAt, identity.location), rightX, lineY + 10, { width: rightWidth, align: "center" });
    doc.y = Math.max(doc.y, top + authorityHeight) + 18;
    doc.x = left;
  }

  /** Đánh số giữa lề trên từ trang 2; trang đầu không hiển thị số. */
  private pageNumbers(doc: PDFKit.PDFDocument): void {
    const range = doc.bufferedPageRange();
    for (let index = range.start + 1; index < range.start + range.count; index++) {
      doc.switchToPage(index);
      doc.font("Report").fontSize(13).text(String(index + 1), doc.page.margins.left, mmToPoints(10), { width: doc.page.width - doc.page.margins.left - doc.page.margins.right, align: "center", lineBreak: false });
    }
  }

  /** Bảng sáu cột như Word; lặp tiêu đề khi sang trang và để PDFKit wrap ô dài. */
  private scoreTable(doc: PDFKit.PDFDocument, data: AppraisalReportData): void {
    const left = doc.page.margins.left + mmToPoints(REPORT_LAYOUT.bodyInsetMm);
    const width = doc.page.width - left - doc.page.margins.right;
    const columns = REPORT_LAYOUT.scoreColumnRatios.map((ratio) => ratio * width);
    const bottom = () => doc.page.height - doc.page.margins.bottom;
    const height = (values: string[], bold = false) => {
      doc.font(bold ? "ReportBold" : "Report").fontSize(REPORT_LAYOUT.tableSize);
      return Math.max(...values.map((value, index) => doc.heightOfString(value, { width: columns[index] - 8 }))) + 12;
    };
    const draw = (values: string[], header = false, bold = false) => {
      doc.table({ position: { x: left, y: doc.y }, maxWidth: width, columnStyles: columns,
        defaultStyle: { border: 0.5, padding: 4 },
        data: [values.map((text, index) => ({ text, align: { x: header || index !== 1 ? "center" as const : "left" as const, y: "center" as const }, font: { src: header || bold ? "ReportBold" : "Report", size: REPORT_LAYOUT.tableSize }, ...(header ? { type: "TH" as const, backgroundColor: "#EDEDED" } : bold ? { backgroundColor: "#F7F7F7" } : {}) }))],
      });
    };
    const headerHeight = height(APPRAISAL_SCORE_HEADERS, true);
    const firstHeight = data.scores.length ? height(appraisalScoreCells(data.scores[0]), data.scores[0].isGroup) : 0;
    if (doc.y + headerHeight + firstHeight > bottom()) doc.addPage();
    draw(APPRAISAL_SCORE_HEADERS, true);
    for (const score of data.scores) {
      const cells = appraisalScoreCells(score);
      if (doc.y + height(cells, score.isGroup) > bottom()) {
        doc.addPage();
        draw(APPRAISAL_SCORE_HEADERS, true);
      }
      draw(cells, false, score.isGroup);
    }
    doc.x = left;
    doc.font("Report").fontSize(REPORT_LAYOUT.bodySize).moveDown(0.5);
  }

  /** Giữ khối ký trên cùng trang, định vị hai cột theo lề thay cho khoảng trắng. */
  private signatures(doc: PDFKit.PDFDocument): void {
    const gap = 15 + REPORT_LAYOUT.signatureBlankLines * (REPORT_LAYOUT.bodySize * 1.15 + 6);
    if (doc.y + gap + 115 > doc.page.height - doc.page.margins.bottom) doc.addPage();
    doc.y += gap;
    const left = doc.page.margins.left;
    const half = (doc.page.width - left - doc.page.margins.right) / 2;
    const top = doc.y;
    doc.font("ReportBold").fontSize(13).text("ĐẠI DIỆN ĐƠN VỊ", left, top, { width: half, align: "left" });
    doc.text("BAN THANH NIÊN", left + half, top, { width: half, align: "right" });
    doc.font("ReportItalic").text("(Ký, ghi rõ họ tên)", left, top + 24, { width: half, align: "left" });
    doc.text("(Ký, ghi rõ họ tên)", left + half, top + 24, { width: half, align: "right" });
    doc.x = left;
    doc.y = top + 115;
  }

  /** Giữ tiêu đề gần nội dung kế tiếp, chỉ chủ động sang trang khi khoảng trống không đủ */
  private heading(doc: PDFKit.PDFDocument, text: string, size = 13, insetMm = 0): void {
    if (doc.y > doc.page.height - doc.page.margins.bottom - 80) doc.addPage();
    doc.x = doc.page.margins.left + mmToPoints(insetMm);
    doc.y += 8;
    doc.font("ReportBold").fontSize(size).text(text, { width: doc.page.width - doc.x - doc.page.margins.right });
    doc.y += 6;
  }

  /** Ghi một đoạn Unicode có thể dài nhiều trang, PDFKit tự wrap và giữ lề A4 */
  private line(doc: PDFKit.PDFDocument, text: string, insetMm: number = REPORT_LAYOUT.bodyInsetMm): void {
    doc.x = doc.page.margins.left + mmToPoints(insetMm);
    doc.font("Report").fontSize(REPORT_LAYOUT.bodySize).text(text, { width: doc.page.width - doc.x - doc.page.margins.right, align: "justify", lineGap: 2.5 });
    doc.y += 6;
  }

  /** Dấu đầu dòng và thụt treo theo mẫu Word, không để dấu nằm riêng ở cuối trang. */
  private bullet(doc: PDFKit.PDFDocument, text: string, insetMm: number = REPORT_LAYOUT.listTextInsetMm): void {
    if (doc.y + 20 > doc.page.height - doc.page.margins.bottom) doc.addPage();
    const markerX = doc.page.margins.left + mmToPoints(insetMm - REPORT_LAYOUT.listHangingMm);
    doc.save().circle(markerX + 1.6, doc.y + 6.5, 1.6).fill("black").restore();
    this.line(doc, text, insetMm);
  }
}
