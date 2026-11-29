import { Inject, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AlignmentType, BorderStyle, Document, Header, HeadingLevel, Packer, PageNumber, Paragraph, Tab, Table, TableCell, TableLayoutType, TableRow, TabStopType, TextRun, VerticalAlign, WidthType } from "docx";
import { APPRAISAL_SCORE_HEADERS, appraisalScoreCells, appraisalSections, reportDate, reportFeedbackType, reportStatus, scoreDetails, type AppraisalReportData, type GeneratedReport } from "./report-data.js";
import { mmToTwips, REPORT_LAYOUT, reportDateline, reportIdentity } from "./report-layout.js";

const textWidth = mmToTwips(210) - mmToTwips(30) - mmToTwips(20);
const noBorder = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const rule = { style: BorderStyle.SINGLE, size: 4, color: "000000" };

/** Biên bản A4, Times New Roman, tiêu đề và bảng đen trắng; phần ký không dùng bảng. */
@Injectable()
export class WordReportGenerator {
  constructor(@Optional() @Inject(ConfigService) private readonly config?: ConfigService) {}

  async generateAppraisal(data: AppraisalReportData): Promise<GeneratedReport> {
    const sections = appraisalSections(data);
    const headingStyle = { run: { font: "Times New Roman", size: 26, bold: true, color: "000000" }, paragraph: { spacing: { before: 180, after: 120 }, keepNext: true } };
    const document = new Document({
      creator: data.period.createdByName, title: "Biên bản thẩm định kết quả thi đua",
      styles: { default: {
        document: { run: { font: "Times New Roman", size: 26, color: "000000" }, paragraph: { alignment: AlignmentType.JUSTIFIED, spacing: { after: 120, line: 276 } } },
        heading1: headingStyle, heading2: headingStyle, heading3: headingStyle,
      } },
      sections: [{
        properties: { titlePage: true, page: { size: { width: mmToTwips(210), height: mmToTwips(297) }, margin: { top: mmToTwips(20), bottom: mmToTwips(20), left: mmToTwips(30), right: mmToTwips(20), header: mmToTwips(10) } } },
        headers: {
          first: new Header({ children: [new Paragraph("")] }),
          default: new Header({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], font: "Times New Roman", size: 26 })] })] }),
        },
        children: [
          this.letterhead(data),
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 220, after: 60 }, keepNext: true, children: [new TextRun({ text: "BIÊN BẢN", bold: true, size: 28 })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 180 }, keepNext: true, children: [new TextRun({ text: "Thẩm định kết quả thi đua", bold: true, size: 28 })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 160 }, children: [new TextRun({ text: sections.heading[0], bold: true, italics: data.evaluation.status !== "FINALIZED" })] }),
          this.heading("I. THÔNG TIN CHUNG"),
          ...sections.heading.slice(1).map((text) => this.body(text)),
          this.heading("II. KẾT QUẢ THẨM ĐỊNH"),
          new Table({
            width: { size: textWidth, type: WidthType.DXA }, layout: TableLayoutType.FIXED,
            columnWidths: REPORT_LAYOUT.scoreColumnRatios.map((ratio) => Math.round(textWidth * ratio)),
            borders: { top: rule, bottom: rule, left: rule, right: rule, insideHorizontal: rule, insideVertical: rule },
            rows: [this.scoreRow(APPRAISAL_SCORE_HEADERS, true), ...data.scores.map((score) => this.scoreRow(appraisalScoreCells(score), false, score.isGroup))],
          }),
          this.heading("III. DIỄN GIẢI VÀ MINH CHỨNG"),
          ...data.scores.flatMap((score) => [
            new Paragraph({ heading: score.isGroup ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3, indent: { left: mmToTwips(Math.min(score.depth, 3) * 3) }, children: [new TextRun({ text: `${score.code} — ${score.name}`, bold: true })] }),
            ...scoreDetails(score).map((text) => this.body(text)),
          ]),
          this.heading("IV. TỔNG KẾT VÀ LỊCH BỔ SUNG"),
          ...sections.conclusion.map((text) => this.body(text)),
          this.heading("V. LỊCH SỬ HỒ SƠ"),
          ...(data.histories.length ? data.histories.map((history) => this.body(`${reportDate(history.createdAt)} — ${history.actorName}: ${reportStatus(history.fromStatus)} → ${reportStatus(history.toStatus)}; ${history.comment ?? "Không có ghi chú"}`)) : [this.body("Chưa có lịch sử chuyển trạng thái")]),
          this.heading("VI. NHẬN XÉT VÀ PHẢN HỒI"),
          ...(data.feedbacks.length ? data.feedbacks.map((feedback) => this.body(`${reportDate(feedback.createdAt)} — ${feedback.authorName} (${reportFeedbackType(feedback.type)}): ${feedback.content}`, true)) : [this.body("Chưa có phản hồi")]),
          this.heading("VII. XÁC NHẬN"),
          this.signatureLine("ĐẠI DIỆN ĐƠN VỊ", "BAN THANH NIÊN", true),
          this.signatureLine("(Ký, ghi rõ họ tên)", "(Ký, ghi rõ họ tên)"),
          new Paragraph({ spacing: { after: 0 }, children: [new TextRun("")] }),
        ],
      }],
    });
    return { buffer: await Packer.toBuffer(document), contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", extension: "docx" };
  }

  /** Hai ô đầu trang không viền, độc lập căn giữa quốc hiệu và tên cơ quan. */
  private letterhead(data: AppraisalReportData): Table {
    const identity = reportIdentity(this.config);
    const paragraph = (text: string, size: number, bold = false, italics = false, underline = false) => new Paragraph({
      alignment: AlignmentType.CENTER, spacing: { after: 80, line: 240 },
      ...(underline ? { border: { bottom: { ...rule, space: 4 } }, indent: { left: mmToTwips(20), right: mmToTwips(20) } } : {}),
      children: [new TextRun({ text, size, bold, italics })],
    });
    return new Table({
      width: { size: textWidth, type: WidthType.DXA }, layout: TableLayoutType.FIXED,
      columnWidths: [Math.round(textWidth * 0.37), Math.round(textWidth * 0.63)],
      borders: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder, insideHorizontal: noBorder, insideVertical: noBorder },
      rows: [new TableRow({ cantSplit: true, children: [
        new TableCell({ margins: { top: 0, bottom: 0, left: 0, right: 120 }, children: [paragraph(identity.authority.toLocaleUpperCase("vi-VN"), 24, true)] }),
        new TableCell({ margins: { top: 0, bottom: 0, left: 0, right: 0 }, children: [paragraph(REPORT_LAYOUT.nation, 24, true), paragraph(REPORT_LAYOUT.motto, 26, true, false, true), paragraph(reportDateline(data.period.generatedAt, identity.location), 26, false, true)] }),
      ] })],
    });
  }

  private heading(text: string): Paragraph {
    return new Paragraph({ text, heading: HeadingLevel.HEADING_1, keepNext: true });
  }

  /** Nhãn ngắn in đậm, phần diễn giải canh đều; giữ nguyên văn bản trong snapshot. */
  private body(text: string, prose = false): Paragraph {
    const colon = text.indexOf(":");
    const children = colon > 0 && colon < 50 && !/^\d/u.test(text)
      ? [new TextRun({ text: text.slice(0, colon + 1), bold: true }), new TextRun(text.slice(colon + 1))]
      : [new TextRun(text)];
    return new Paragraph({ children, ...(prose ? { indent: { firstLine: mmToTwips(10) } } : {}) });
  }

  private signatureLine(left: string, right: string, bold = false): Paragraph {
    return new Paragraph({ alignment: AlignmentType.LEFT, tabStops: [{ type: TabStopType.RIGHT, position: textWidth }], keepNext: bold,
      spacing: { before: bold ? 120 : 0, after: bold ? 100 : 1600 },
      children: [new TextRun({ text: left, bold, italics: !bold }), new TextRun({ children: [new Tab(), right], bold, italics: !bold })],
    });
  }

  private scoreRow(values: string[], header = false, group = false): TableRow {
    return new TableRow({ tableHeader: header, cantSplit: true, children: values.map((text, index) => new TableCell({
      verticalAlign: VerticalAlign.CENTER, margins: { top: 90, bottom: 90, left: 80, right: 80 },
      ...(header || group ? { shading: { fill: header ? "EDEDED" : "F7F7F7" } } : {}),
      children: [new Paragraph({ alignment: header || index !== 1 ? AlignmentType.CENTER : AlignmentType.LEFT, spacing: { after: 0, line: 240 }, children: [new TextRun({ text, size: 22, bold: header || group })] })],
    })) });
  }
}
