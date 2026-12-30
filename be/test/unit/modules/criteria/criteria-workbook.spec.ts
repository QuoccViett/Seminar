import assert from "node:assert/strict";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { Prisma } from "../../../../src/generated/prisma/client.js";
import { CriteriaService } from "../../../../src/modules/criteria/criteria.service.js";
import { createCriteriaTemplate, parseCriteriaWorkbook, validateCriteriaImport, CRITERIA_HEADERS } from "../../../../src/modules/criteria/criteria-workbook.js";

const decimal = (value: number) => new Prisma.Decimal(value);
async function spreadsheet(data: unknown[][]) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("TieuChi");
  sheet.addRow(CRITERIA_HEADERS);
  data.forEach((row) => sheet.addRow(row));
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  return { buffer, size: buffer.length, originalname: "criteria.xlsx" };
}

test("mẫu 30 tiêu chí phẳng tổng 300, minh chứng tùy chọn, đọc lại không mất cột", async () => {
  const buffer = await createCriteriaTemplate();
  const rows = await parseCriteriaWorkbook({ buffer, size: buffer.length, originalname: "template.xlsx" });
  const result = validateCriteriaImport(rows, [], decimal(300));
  assert.equal(result.invalidRows, 0);
  assert.equal(result.validRows, 30);
  assert.equal(result.totalMaxScore, 300);
  assert.equal(result.remainingScore, 0);
  assert.ok(rows.every((row) => row.maxScore === 10 && !row.parentCode && !row.evidenceRequired && row.allowText && row.allowFile && row.allowLink));
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as never);
  for (const sheet of workbook.worksheets) {
    assert.equal(sheet.getCell("A1").font.color?.argb, "FF000000");
    assert.equal((sheet.getCell("A1").fill as ExcelJS.FillPattern).pattern, "none");
  }
  assert.equal(workbook.getWorksheet("TieuChi")!.getCell("C2").numFmt ?? "General", "General");
});

test("cột tùy chọn có thể trống, mã văn bản và điểm thập phân giữ nguyên", async () => {
  const rows = await parseCriteriaWorkbook(await spreadsheet([["1.10", "Nội dung", "7,5", "", "Mô tả", "Link bài viết"]]));
  const result = validateCriteriaImport(rows, [], decimal(300));
  assert.equal(result.invalidRows, 0);
  assert.equal(rows[0]!.code, "1.10");
  assert.equal(rows[0]!.maxScore, 7.5);
  assert.equal(rows[0]!.sortOrder, 1);
  assert.equal(rows[0]!.description, "Mô tả");
  assert.equal(rows[0]!.evidenceRequirement, "Link bài viết");
  assert.equal(result.remainingScore, 292.5);
});

test("mẫu và kiểm tra dùng tổng cấu hình 100, 125.5, 500 thay vì cố định 300", async () => {
  for (const max of [5, 15.01, 100, 125.5, 500]) {
    const buffer = await createCriteriaTemplate(max);
    const rows = await parseCriteriaWorkbook({ buffer, size: buffer.length, originalname: "template.xlsx" });
    const result = validateCriteriaImport(rows, [], decimal(max));
    assert.equal(result.invalidRows, 0);
    assert.equal(result.periodMaxScore, max);
    assert.ok(result.totalMaxScore <= max);
    assert.equal(result.remainingScore, 0);
  }
  const rows = await parseCriteriaWorkbook(await spreadsheet([["X", "Tiêu chí", 10]]));
  const over = validateCriteriaImport(rows, [{ id: "old", code: "old", parentId: null, maxScore: decimal(95) }], decimal(100));
  assert.equal(over.totalMaxScore, 105);
  assert.equal(over.invalidRows, 1);
  assert.match(over.rows[0]!.errors.join(" "), /vượt 100/u);
});

test("từ chối công thức, điểm ngoài 5–15, mã trùng và vượt tổng 300", async () => {
  for (const data of [
    [["X", "Mục", 0]], [["X", "Mục", 4.99]], [["X", "Mục", 15.01]], [["X", "Mục", 10.001]],
    [["X", "Mục", { formula: "5+5", result: 10 }]], [["X", "Mục", 10], ["X", "Trùng", 10]],
    Array.from({ length: 31 }, (_, i) => [`TC${i}`, "Mục", 10]),
  ]) {
    const rows = await parseCriteriaWorkbook(await spreadsheet(data));
    assert.ok(validateCriteriaImport(rows, [], decimal(300)).invalidRows > 0);
  }
  const rows = await parseCriteriaWorkbook(await spreadsheet([["X", "Mục", 10]]));
  assert.ok(validateCriteriaImport(rows, [{ id: "old", code: "X", parentId: null, maxScore: decimal(10) }], decimal(300)).invalidRows);
});

test("không bỏ qua dữ liệu sai sheet, sai tiêu đề, tệp rỗng hoặc sai định dạng", async () => {
  await assert.rejects(parseCriteriaWorkbook(undefined as never));
  const file = await spreadsheet([["X", "Mục", 10]]);
  await assert.rejects(parseCriteriaWorkbook({ ...file, originalname: "x.csv" }));
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("TieuChi");
  sheet.addRow(CRITERIA_HEADERS);
  sheet.addRow(["X", "Mục", 10]);
  workbook.addWorksheet("Khac").addRow(["Không được bỏ qua"]);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  await assert.rejects(parseCriteriaWorkbook({ ...file, buffer }));
});

function serviceFixture() {
  const records: { id: string; code: string; parentId: string | null; maxScore: Prisma.Decimal }[] = [];
  const writes: object[][] = [];
  let publishedAt: Date | null = null;
  let auditCount = 0;
  const tx = {
    $queryRaw: async () => [],
    evaluationPeriod: { findUnique: async () => ({ id: "period", publishedAt, maxTotalScore: decimal(300), criteriaMode: "FLAT_300" }) },
    criterion: { findMany: async () => records, createMany: async ({ data }: { data: object[] }) => { writes.push(data); } },
  };
  const prisma = { $transaction: async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx) };
  const service = new CriteriaService(prisma as never, { recordMany: async () => { auditCount++; } } as never, { now: () => new Date() } as never);
  return { service, records, writes, publish: () => { publishedAt = new Date(); }, audits: () => auditCount };
}

test("xem trước không ghi; xác nhận kiểm tra lại và ghi nguyên tử tiêu chí phẳng", async () => {
  const f = serviceFixture();
  const rows = await parseCriteriaWorkbook(await spreadsheet([["TC1", "Tiêu chí 1", 10], ["TC2", "Tiêu chí 2", 15]]));
  await f.service.importWorkbook("period", structuredClone(rows), "admin");
  assert.equal(f.writes.length, 0);
  assert.deepEqual(await f.service.importWorkbook("period", rows, "admin", true), { imported: 2 });
  assert.equal(f.writes.length, 1);
  assert.ok(f.writes[0]!.every((row) => (row as { parentId: unknown }).parentId === null));
  assert.equal(f.audits(), 1);
});

test("thay đổi giữa xem trước và xác nhận bị chặn, không ghi một phần", async () => {
  for (const conflict of ["published", "duplicate", "budget", "invalid"]) {
    const f = serviceFixture();
    const rows = await parseCriteriaWorkbook(await spreadsheet([["X", "Mục", 10]]));
    await f.service.importWorkbook("period", structuredClone(rows), "admin");
    if (conflict === "published") f.publish();
    if (conflict === "duplicate") f.records.push({ id: "existing", code: "X", parentId: null, maxScore: decimal(10) });
    if (conflict === "budget") f.records.push(...Array.from({ length: 30 }, (_, i) => ({ id: `old-${i}`, code: `Y-${i}`, parentId: null, maxScore: decimal(10) })));
    if (conflict === "invalid") rows[0]!.errors.push("Lỗi trong tệp");
    await assert.rejects(f.service.importWorkbook("period", rows, "admin", true));
    assert.equal(f.writes.length, 0);
    assert.equal(f.audits(), 0);
  }
});
