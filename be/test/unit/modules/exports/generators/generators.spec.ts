import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import JSZip from "jszip";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { ExcelReportGenerator } from "../../../../../src/modules/exports/generators/excel.generator.js";
import { PdfReportGenerator } from "../../../../../src/modules/exports/generators/pdf.generator.js";
import { WordReportGenerator } from "../../../../../src/modules/exports/generators/word.generator.js";
import type { AppraisalReportData, ReportPeriodData, SummaryReportData } from "../../../../../src/modules/exports/generators/report-data.js";
import { readReportExcel, readReportPdf, readReportWord } from "../../../../helpers/report-files.js";
import { mmToPoints } from "../../../../../src/modules/exports/generators/report-layout.js";

// Hồ sơ định dạng trích từ hai file người dùng sửa; không phụ thuộc đường dẫn máy cá nhân khi chạy CI.
const approvedLayout = JSON.parse(readFileSync(new URL("../../../../fixtures/approved-report-layout-20261130.json", import.meta.url), "utf8"));

/** Snapshot cố định phục vụ parser độc lập, không gọi hoặc thay backend thật của luồng nghiệm thu
 * Ngưỡng giữ nhãn theo kỳ, thời gian UTC cố định để kiểm hiển thị Việt Nam không phụ thuộc máy chạy
 */
const period: ReportPeriodData = { id: "period", year: 2026, name: "Kỳ thi đua tiếng Việt", phase: "FINAL_REVIEW", maxTotalScore: 90,
  generatedAt: new Date("2026-11-18T00:00:00Z"), createdByName: "Quản trị viên", thresholds: [{ rating: "GOOD", label: "Hoàn thành tốt nhiệm vụ", minPercent: 65, minExclusive: false, color: "#DDEEFF" }] };

/** Kiểm quy mô bộ demo 34 đơn vị cùng ký tự có nguy cơ thành công thức
 * Mọi cột số phải giữ kiểu number còn chuỗi =,+,-,@ phải giữ đúng văn bản khi đọc lại XLSX
 */
test("XLSX 34 đơn vị giữ số và chuỗi thuần, không cắt mất dòng cuối", async () => {
  const data: SummaryReportData = { period, rows: Array.from({ length: 34 }, (_, index) => ({ unitCode: `DV${index}`, unitName: `${["=", "+", "-", "@"][index % 4]}Đơn vị tiếng Việt ${index}`, evaluationStatus: "FINALIZED", submittedAt: period.generatedAt, finalizedAt: period.generatedAt,
    selfTotal: 90, currentTotal: 63, finalScore: 63, finalPercent: 70, finalRating: "GOOD", ratingLabel: "Hoàn thành tốt nhiệm vụ", ratingColor: "#DDEEFF" })) };
  const workbook = await readReportExcel((await new ExcelReportGenerator().generateSummary(data)).buffer);
  const sheet = workbook.getWorksheet("Tổng hợp")!;
  assert.ok(!JSON.stringify(sheet.model).includes("Điểm thẩm định hiện tại là TẠM TÍNH"));
  assert.equal(sheet.rowCount, 50); assert.equal(sheet.getCell("A44").value, 34);
  for (let col = 5; col <= 11; col++) assert.equal(sheet.getRow(45).getCell(col).value, null);
  assert.equal(sheet.getCell("D45").value, "34 hồ sơ"); assert.equal(sheet.getCell("L45").value, "34 hồ sơ đã chốt");
  for (let row = 11; row <= 45; row++) {
    if (row <= 44) { assert.equal(sheet.getCell(`C${row}`).type, 3); assert.equal(typeof sheet.getCell(`G${row}`).value, "number"); }
    for (let col = 1; col <= 12; col++) {
      assert.equal(sheet.getRow(row).getCell(col).alignment.horizontal, "center");
      assert.equal(sheet.getRow(row).getCell(col).alignment.vertical, "middle");
    }
  }
  assert.match(String(sheet.getCell("A8").value), /07:00:00/);
  assert.equal(sheet.getCell("A48").value, "ĐẠI DIỆN ĐƠN VỊ");
  assert.equal(sheet.getCell("G48").value, "BAN THANH NIÊN");
  for (const address of ["A48", "G48", "A49", "G49"]) {
    assert.equal(sheet.getCell(address).alignment.horizontal, approvedLayout.excel.signatureAlignment);
    assert.ok(!sheet.getCell(address).alignment.indent);
  }
  assert.equal(sheet.getCell("A47").value, null, "Mẫu không có nhãn XÁC NHẬN ở trên hai khối ký");
  for (const row of [6, 7, 8]) assert.equal(sheet.getCell(`A${row}`).alignment.indent, 1);
  assert.deepEqual(sheet.columns.map((column) => column.width), approvedLayout.excel.columns);
  for (const item of approvedLayout.excel.headerHeights) {
    if (item.row !== 9) assert.equal(sheet.getRow(item.row > 9 ? item.row - 1 : item.row).height, item.height);
  }
  assert.equal(sheet.pageSetup.scale, approvedLayout.excel.printScale);
  assert.equal(sheet.properties.defaultRowHeight, approvedLayout.excel.defaultRowHeight);
  assert.equal(sheet.getRow(11).height, 37.95);
  assert.equal(sheet.getRow(45).height, 28.05);
  assert.equal(sheet.getCell("A49").value, "(Ký, ghi rõ họ tên)");
  assert.equal(sheet.getCell("G49").value, "(Ký, ghi rõ họ tên)");
  assert.deepEqual(sheet.getCell("A48").border ?? {}, {});
  assert.equal(sheet.pageSetup.printArea, "A1:L50");
  assert.equal(sheet.autoFilter, "A10:L44");
  assert.equal(sheet.getCell("F1").value, "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM");
  assert.equal(sheet.getCell("F2").value, "Độc lập - Tự do - Hạnh phúc");
  assert.equal(sheet.pageSetup.printTitlesRow, "10:10");
  assert.equal(sheet.views[0].showGridLines, false);
  assert.ok(Math.abs(sheet.pageSetup.margins!.left - 30 / 25.4) < 0.001);
  assert.ok(sheet.getRow(11).height! >= 28);
});

/** Kiểm 30 lá và diễn giải dài qua nhiều trang bằng bytes PDF/Word thật
 * Điểm nhóm rỗng và phần cuối/chữ ký phải còn nguyên, ký tự XML được escape thay vì mất nội dung
 */
test("biên bản 30 tiêu chí dài giữ tiếng Việt qua ngắt trang PDF và Word", async () => {
  const data: AppraisalReportData = {
    period, unit: { code: "DV01", name: "Đơn vị thẩm định tiếng Việt" },
    evaluation: { id: "evaluation", status: "PENDING_REVIEW", submittedAt: period.generatedAt, finalizedAt: null, supplementRequestedAt: null, supplementStartAt: null, supplementDeadline: null, supplementSubmittedAt: null,
      finalScore: null, finalPercent: null, finalRating: null, finalRatingLabel: null, finalizedByName: null, selfTotal: 90, currentTotal: 63, currentPercent: 70, currentRatingLabel: "Hoàn thành tốt nhiệm vụ" },
    scores: Array.from({ length: 30 }, (_, index) => ({ code: `TC${index + 1}`, name: `Tiêu chí tiếng Việt ${index + 1} & đối chiếu`, depth: 1, isGroup: false, maxScore: 3, selfScore: 3, adminScore: 2.1, currentScore: 2.1,
      selfNote: "Diễn giải kết quả có dấu và ngắt trang ".repeat(20), adminComment: "Lý do điều chỉnh điểm thẩm định", reviewerName: "Người thẩm định", reviewedAt: period.generatedAt,
      evidences: [{ id: "tham-chieu", label: "Báo cáo kiểm chứng.docx", round: "INITIAL" }], needsSupplement: false, supplementNote: null, supplementedAt: null, baseline: null })),
    feedbacks: [{ type: "GENERAL", content: "KẾT THÚC NỘI DUNG KIỂM CHỨNG", authorName: "Người kiểm", createdAt: period.generatedAt }], histories: [],
  };
  const pdfBytes = (await new PdfReportGenerator(new ConfigService()).generateAppraisal(data)).buffer;
  const pdf = await readReportPdf(pdfBytes);
  const wordBytes = (await new WordReportGenerator().generateAppraisal(data)).buffer;
  const xml = await readReportWord(wordBytes);
  assert.ok(pdf.pages >= 5); assert.ok(pdf.text.includes("TC30"));
  assert.ok(pdf.text.includes("KẾT THÚC NỘI DUNG KIỂM CHỨNG") && pdf.text.includes("BAN THANH NIÊN"));
  assert.ok(xml.includes("TC30") && xml.includes("&amp; đối chiếu")); assert.ok(xml.includes("CHƯA CHỐT"));
  for (const content of [pdf.text, xml]) {
    assert.ok(content.includes("THẨM ĐỊNH KẾT QUẢ THI ĐUA"));
    assert.ok(!content.includes("Thẩm định kết quả thi đua"));
    assert.ok(!content.includes("VII. XÁC NHẬN"));
  }
  assert.equal((xml.match(/<w:tbl>/g) ?? []).length, 2, "Đầu trang không viền và bảng điểm; chữ ký phải là đoạn văn");
  assert.match(xml, /w:val="right" w:pos="9071"/);
  assert.ok(xml.includes("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM"));
  assert.ok(xml.includes('w:left="1701"') && xml.includes('w:right="1134"') && xml.includes('w:top="1134"') && xml.includes('w:bottom="1134"'));
  assert.ok(xml.includes("<w:titlePg"));
  const zip = await JSZip.loadAsync(wordBytes);
  const styles = await zip.file("word/styles.xml")!.async("string");
  assert.ok(styles.includes('w:ascii="Times New Roman"') && styles.includes('w:sz w:val="26"'));
  const headers = await Promise.all(Object.keys(zip.files).filter((name) => /^word\/header\d+\.xml$/.test(name)).map((name) => zip.file(name)!.async("string")));
  assert.ok(headers.some((header) => header.includes("PAGE")), "Số trang phải là trường Word cập nhật được");
  const wordParagraphs = xml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g)!;
  const numbering = await zip.file("word/numbering.xml")!.async("string");
  for (const left of [approvedLayout.word.evidenceIndentTwips, approvedLayout.word.eventIndentTwips]) {
    assert.match(numbering, new RegExp(`<w:ind(?=[^>]*w:left="${left}")(?=[^>]*w:hanging="${approvedLayout.word.hangingTwips}")[^>]*>`));
  }
  assert.equal((xml.match(/<w:numPr>/g) ?? []).length, 31, "Mỗi minh chứng và phản hồi dùng một mục danh sách");
  const signatureIndex = wordParagraphs.findIndex((paragraph) => paragraph.includes("ĐẠI DIỆN ĐƠN VỊ"));
  for (const paragraph of wordParagraphs.slice(signatureIndex - approvedLayout.word.signatureBlankParagraphs, signatureIndex)) {
    assert.ok(!/<w:t[\s>]/.test(paragraph), "Giữ ba đoạn trắng trước phần ký như mẫu người dùng");
  }
  const metadataParagraph = wordParagraphs.find((paragraph) => paragraph.includes("Kỳ đánh giá:"))!;
  assert.match(metadataParagraph, /<w:ind[^>]*w:left="567"/);
  const signatureXml = xml.slice(xml.indexOf("ĐẠI DIỆN ĐƠN VỊ"));
  assert.ok(!signatureXml.includes("<w:tbl>"));
  assert.ok(signatureXml.includes("<w:tab/>") && signatureXml.includes("BAN THANH NIÊN"));

  // Kiểm tọa độ/đồ họa từ bytes xuất, không chỉ tìm văn bản có sẵn trong đầu vào.
  const task = getDocument({ data: new Uint8Array(pdfBytes), verbosity: 0 });
  const document = await task.promise;
  try {
    let tablePages = 0;
    let signatures = false;
    let indentedMetadata = false;
    let indentedCriterion = false;
    let evidenceList = false;
    let feedbackList = false;
    for (let index = 1; index <= document.numPages; index++) {
      const page = await document.getPage(index);
      const items = (await page.getTextContent()).items.filter((item) => "str" in item).map((item) => ({ ...item, str: item.str.normalize("NFC") }));
      const header = items.find((item) => item.str === "Mã");
      const metadata = items.find((item) => item.str.startsWith("Kỳ đánh giá:"));
      if (metadata) { indentedMetadata = true; assert.ok(Math.abs(metadata.transform[4] - mmToPoints(40)) < 1); }
      const criterion = items.find((item) => item.str.startsWith("TC1 —"));
      if (criterion) { indentedCriterion = true; assert.ok(Math.abs(criterion.transform[4] - mmToPoints(38)) < 1); }
      const evidence = items.find((item) => item.str.startsWith("Minh chứng [tham-chieu]"));
      if (evidence) { evidenceList = true; assert.ok(Math.abs(evidence.transform[4] - mmToPoints(49.05)) < 1); }
      const feedback = items.find((item) => item.str.includes("Người kiểm (Nhận xét chung)"));
      if (feedback) { feedbackList = true; assert.ok(Math.abs(feedback.transform[4] - mmToPoints(42.7)) < 1); }
      if (header) {
        tablePages++;
        const names = ["Mã", "Tiêu chí", "Tối đa", "Tự chấm", "Thẩm định", "Chênh lệch"];
        const cells = names.map((name) => items.find((item) => item.str === name && Math.abs(item.transform[5] - header.transform[5]) < 1));
        assert.ok(cells.every(Boolean), "Sáu tiêu đề phải nằm trên cùng hàng bảng PDF");
        for (let col = 1; col < cells.length; col++) assert.ok(cells[col]!.transform[4] > cells[col - 1]!.transform[4]);
        assert.ok((await page.getOperatorList()).fnArray.includes(OPS.constructPath), "Bảng PDF phải có đường kẻ thật");
      }
      const left = items.find((item) => item.str === "ĐẠI DIỆN ĐƠN VỊ");
      const right = items.find((item) => item.str === "BAN THANH NIÊN");
      if (left && right) {
        signatures = true;
        assert.ok(Math.abs(left.transform[4] - mmToPoints(30)) < 1);
        assert.ok(Math.abs(right.transform[4] + right.width - (page.view[2] - mmToPoints(20))) < 1);
        assert.ok(Math.abs(left.transform[5] - right.transform[5]) < 1);
        assert.equal(items.filter((item) => item.str === "(Ký, ghi rõ họ tên)").length, 2, "Hai hướng dẫn ký phải cùng trang với chức danh");
      }
      const numbers = items.filter((item) => item.transform[5] > page.view[3] - mmToPoints(20));
      if (index > 1) assert.ok(numbers.some((item) => item.str === String(index)), "Trang sau phải có số ở giữa lề trên");
      else assert.ok(!numbers.some((item) => item.str === "1"), "Trang đầu không hiển thị số trang");
    }
    assert.ok(tablePages >= 2, "Bảng dài phải lặp tiêu đề ở trang kế tiếp");
    assert.ok(signatures, "Chữ ký hai bên phải nằm cùng trang");
    assert.ok(indentedMetadata && indentedCriterion, "Nội dung và tiêu chí phải thụt vào dưới tiêu đề La Mã");
    assert.ok(evidenceList && feedbackList, "PDF phải đồng bộ thụt treo của danh sách trong Word mẫu");
  } finally { await task.destroy(); }
});

test("XLSX không có hồ sơ vẫn có tổng bằng không và phần ký trong vùng in", async () => {
  const workbook = await readReportExcel((await new ExcelReportGenerator().generateSummary({ period, rows: [] })).buffer);
  const sheet = workbook.getWorksheet("Tổng hợp")!;
  assert.equal(sheet.getCell("E11").value, null);
  assert.equal(sheet.getCell("D11").value, "0 hồ sơ");
  assert.equal(sheet.getCell("A14").value, "ĐẠI DIỆN ĐƠN VỊ");
  assert.equal(sheet.getCell("G14").value, "BAN THANH NIÊN");
  assert.equal(sheet.pageSetup.printArea, "A1:L16");
});

test("quốc hiệu, cơ quan, ngày Việt Nam và bộ serif đóng gói có đủ tiếng Việt", async () => {
  const font = (name: string) => fileURLToPath(new URL(`../../../../../assets/fonts/${name}`, import.meta.url));
  const config = new ConfigService({ REPORT_EXPORT_AUTHORITY: "BAN THANH NIÊN KIỂM THỬ", REPORT_EXPORT_LOCATION: "Hà Nội",
    REPORT_EXPORT_FONT_PATH: font("Tinos-Regular.ttf"), REPORT_EXPORT_FONT_BOLD_PATH: font("Tinos-Bold.ttf"), REPORT_EXPORT_FONT_ITALIC_PATH: font("Tinos-Italic.ttf") });
  const samplePeriod = { ...period, generatedAt: new Date("2026-11-28T17:30:00Z") };
  const data: AppraisalReportData = { period: samplePeriod, unit: { code: "DV01", name: "Đơn vị kiểm tra phông chữ tiếng Việt" },
    evaluation: { id: "sample", status: "DRAFT", submittedAt: null, finalizedAt: null, supplementRequestedAt: null, supplementStartAt: null, supplementDeadline: null, supplementSubmittedAt: null,
      finalScore: null, finalPercent: null, finalRating: null, finalRatingLabel: null, finalizedByName: null, selfTotal: 0, currentTotal: 0, currentPercent: 0, currentRatingLabel: null },
    scores: [], histories: [], feedbacks: [] };
  const pdfBytes = (await new PdfReportGenerator(config).generateAppraisal(data)).buffer;
  const pdf = await readReportPdf(pdfBytes);
  const xml = await readReportWord((await new WordReportGenerator(config).generateAppraisal(data)).buffer);
  const workbook = await readReportExcel((await new ExcelReportGenerator(config).generateSummary({ period: samplePeriod, rows: [] })).buffer);
  for (const text of ["CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", "Độc lập - Tự do - Hạnh phúc", "BAN THANH NIÊN KIỂM THỬ", "Hà Nội, ngày 29 tháng 11 năm 2026", "CHƯA CHỐT", "Đơn vị kiểm tra phông chữ tiếng Việt"]) {
    assert.ok(pdf.text.includes(text), `PDF serif thiếu nội dung: ${text}`);
    assert.ok(xml.includes(text), `Word thiếu nội dung: ${text}`);
  }
  assert.match(pdfBytes.toString("latin1"), /Tinos-Regular/);
  assert.equal(workbook.getWorksheet("Tổng hợp")!.getCell("F3").value, "Hà Nội, ngày 29 tháng 11 năm 2026");
  for (const text of ["Mẫu làm việc phục vụ đồ án", "chờ giảng viên xác nhận"]) {
    assert.ok(!pdf.text.includes(text) && !xml.includes(text));
  }
});

test("XLSX cột Thời điểm nộp hiển thị lần đầu, giờ khóa hệ thống và nộp bổ sung", async () => {
  const first = new Date("2026-12-29T00:07:43Z");
  const locked = new Date("2026-12-29T09:00:00Z");
  const supplement = new Date("2026-12-30T01:00:00Z");
  const base = { selfTotal: 10, currentTotal: 10, finalScore: 10, finalPercent: 100, finalRating: "GOOD", ratingLabel: "Hoàn thành tốt nhiệm vụ", ratingColor: "#DDEEFF", finalizedAt: supplement };
  const data: SummaryReportData = {
    period,
    rows: [
      { ...base, unitCode: "DV1", unitName: "Đơn vị tự nộp có bổ sung", evaluationStatus: "FINALIZED", submittedAt: first, autoLockedAt: null, supplementSubmittedAt: supplement },
      { ...base, unitCode: "DV2", unitName: "Đơn vị hệ thống khóa", evaluationStatus: "FINALIZED", submittedAt: null, autoLockedAt: locked, supplementSubmittedAt: null },
      { ...base, unitCode: "DV3", unitName: "Đơn vị khóa rồi bổ sung", evaluationStatus: "FINALIZED", submittedAt: null, autoLockedAt: locked, supplementSubmittedAt: supplement },
      { ...base, unitCode: "DV4", unitName: "Đơn vị đang tự chấm", evaluationStatus: "DRAFT", submittedAt: null, autoLockedAt: null, supplementSubmittedAt: null, finalizedAt: null, finalScore: null, finalPercent: null, finalRating: null, ratingLabel: null },
    ],
  };
  const workbook = await readReportExcel((await new ExcelReportGenerator().generateSummary(data)).buffer);
  const sheet = workbook.getWorksheet("Tổng hợp")!;
  assert.match(String(sheet.getCell("J11").value), /^Lần đầu: .*29\/12\/2026\nBổ sung: .*30\/12\/2026$/u);
  assert.match(String(sheet.getCell("J12").value), /16:00:00 29\/12\/2026/u);
  assert.match(String(sheet.getCell("J13").value), /^Lần đầu: .*16:00:00 29\/12\/2026\nBổ sung: .*08:00:00 30\/12\/2026$/u);
  assert.equal(sheet.getCell("J14").value, null);
  assert.ok((sheet.getRow(11).height ?? 0) > (sheet.getRow(12).height ?? 0));
});
