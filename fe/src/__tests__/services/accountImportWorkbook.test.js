// @vitest-environment node
import { expect, test } from "vitest";
import ExcelJS from "exceljs";
import { generateAccountRows, fillAccountImportTemplate } from "../../services/accountImportWorkbook";

test("bản xem trước tải xuống giữ cột server, số thứ tự và ô văn bản để sửa rồi nhập lại", async () => {
  const workbook = new ExcelJS.Workbook();
  const template = workbook.addWorksheet("Import UNIT");
  const headers = ["unitCode", "unitName", "unitType", "username", "fullName", "email", "phone"];
  template.addRow(headers);
  template.addRow(["SAMPLE", "Đơn vị mẫu", "DON_VI_TRUC_THUOC", "sample", "Mẫu", "sample@example.com", "0900000001"]);
  const rows = generateAccountRows({ quantity: 3, startNumber: 9, prefix: "DV", namePrefix: " Đơn vị ", unitType: "DON_VI_TRUC_THUOC" });
  const blob = await fillAccountImportTemplate(new Blob([await workbook.xlsx.writeBuffer()]), rows);
  const downloaded = new ExcelJS.Workbook();
  await downloaded.xlsx.load(await blob.arrayBuffer());
  const sheet = downloaded.worksheets[0];
  expect(downloaded.worksheets).toHaveLength(1);
  expect(sheet.rowCount).toBe(4);
  expect(sheet.getRow(1).values.slice(1)).toEqual(headers);
  expect(sheet.getRow(2).values.slice(1)).toEqual(["DV09", "Đơn vị 09", "DON_VI_TRUC_THUOC", "dv09", "Đơn vị 09", "", ""]);
  expect(sheet.getCell("D4").value).toBe("dv11");
  expect(sheet.getCell("G2").numFmt).toBe("@");
  sheet.getCell("F2").value = "real-recipient@example.com";
  sheet.getCell("G2").value = "0900123456";
  const edited = new ExcelJS.Workbook();
  await edited.xlsx.load(await downloaded.xlsx.writeBuffer());
  expect(edited.worksheets[0].getCell("G2").value).toBe("0900123456");
  expect(edited.worksheets[0].getCell("F2").value).toBe("real-recipient@example.com");
  expect(rows.every((row) => row.email === "" && !Object.hasOwn(row, "password"))).toBe(true);
});

test("bản xem trước từ chối số lượng quá giới hạn và mẫu sai cột", async () => {
  expect(() => generateAccountRows({ quantity: 101, startNumber: 1 })).toThrow(/Số lượng/u);
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Sai mẫu").addRow(["username", "password"]);
  await expect(fillAccountImportTemplate(new Blob([await workbook.xlsx.writeBuffer()]), [])).rejects.toThrow(/đúng định dạng/u);
});
