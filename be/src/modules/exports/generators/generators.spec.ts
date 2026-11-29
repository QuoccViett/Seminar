import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import JSZip from "jszip";
import { fileURLToPath } from "node:url";
import { ExcelReportGenerator } from "./excel.generator.js";
import { PdfReportGenerator } from "./pdf.generator.js";
import { WordReportGenerator } from "./word.generator.js";
import type { AppraisalReportData, ReportPeriodData, SummaryReportData } from "./report-data.js";
import { readReportExcel, readReportPdf, readReportWord } from "../../../../test/integration/vc15-files.js";
import { mmToPoints } from "./report-layout.js";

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
  assert.equal(sheet.rowCount, 51); assert.equal(sheet.getCell("A45").value, 34);
  assert.equal(sheet.getCell("E46").value, 3060); assert.equal(sheet.getCell("G46").value, 2142);
  for (let row = 12; row <= 45; row++) { assert.equal(sheet.getCell(`C${row}`).type, 3); assert.equal(typeof sheet.getCell(`G${row}`).value, "number"); }
  assert.match(String(sheet.getCell("A8").value), /07:00:00/);
  assert.equal(sheet.getCell("A49").value, "ĐẠI DIỆN ĐƠN VỊ");
  assert.equal(sheet.getCell("G49").value, "BAN THANH NIÊN");
  assert.equal(sheet.getCell("A49").alignment.horizontal, "left");
  assert.equal(sheet.getCell("G49").alignment.horizontal, "right");
  assert.equal(sheet.getCell("A50").value, "(Ký, ghi rõ họ tên)");
  assert.equal(sheet.getCell("G50").value, "(Ký, ghi rõ họ tên)");
  assert.deepEqual(sheet.getCell("A49").border ?? {}, {});
  assert.equal(sheet.pageSetup.printArea, "A1:L51");
  assert.equal(sheet.autoFilter, "A11:L45");
  assert.equal(sheet.getCell("F1").value, "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM");
  assert.equal(sheet.getCell("F2").value, "Độc lập - Tự do - Hạnh phúc");
  assert.equal(sheet.pageSetup.printTitlesRow, "11:11");
  assert.equal(sheet.views[0].showGridLines, false);
  assert.ok(Math.abs(sheet.pageSetup.margins!.left - 30 / 25.4) < 0.001);
  assert.ok(sheet.getRow(12).height! >= 28);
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
  const signatureXml = xml.slice(xml.indexOf("XÁC NHẬN"));
  assert.ok(!signatureXml.includes("<w:tbl>"));
  assert.ok(signatureXml.includes("<w:tab/>") && signatureXml.includes("BAN THANH NIÊN"));

  // Kiểm tọa độ/đồ họa từ bytes xuất, không chỉ tìm văn bản có sẵn trong đầu vào.
  const task = getDocument({ data: new Uint8Array(pdfBytes), verbosity: 0 });
  const document = await task.promise;
  try {
    let tablePages = 0;
    let signatures = false;
    for (let index = 1; index <= document.numPages; index++) {
      const page = await document.getPage(index);
      const items = (await page.getTextContent()).items.filter((item) => "str" in item).map((item) => ({ ...item, str: item.str.normalize("NFC") }));
      const header = items.find((item) => item.str === "Mã");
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
  } finally { await task.destroy(); }
});

test("XLSX không có hồ sơ vẫn có tổng bằng không và phần ký trong vùng in", async () => {
  const workbook = await readReportExcel((await new ExcelReportGenerator().generateSummary({ period, rows: [] })).buffer);
  const sheet = workbook.getWorksheet("Tổng hợp")!;
  assert.equal(sheet.getCell("E12").value, 0);
  assert.equal(sheet.getCell("A15").value, "ĐẠI DIỆN ĐƠN VỊ");
  assert.equal(sheet.getCell("G15").value, "BAN THANH NIÊN");
  assert.equal(sheet.pageSetup.printArea, "A1:L17");
});

test("quốc hiệu, cơ quan, ngày Việt Nam và bộ serif đóng gói có đủ tiếng Việt", async () => {
  const font = (name: string) => fileURLToPath(new URL(`../../../../assets/fonts/${name}`, import.meta.url));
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
