import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { createVc12Harness } from "../../helpers/review-support.js";

/** Tạo workbook chỉ trong kiểm thử; ứng dụng nhận tệp thực từ người dùng. */
test("Excel 1/34/100 dòng giữ preview khô và confirm idempotent", { timeout: 600_000 }, async () => {
  const h = await createVc12Harness();
  try {
    for (const count of [1, 34, 100]) {
      const prefix = `gen${randomUUID().slice(0, 8)}`;
      const book = new ExcelJS.Workbook();
      const sheet = book.addWorksheet("TaiKhoan");
      sheet.addRow(["unitCode", "unitName", "unitType", "username", "fullName", "email", "phone"]);
      for (let index = 0; index < count; index++) {
        const number = String(index + 7).padStart(3, "0");
        const username = `${prefix}${number}`;
        sheet.addRow([`${prefix}${number}`, `Đơn vị ${number}`, "DON_VI_TRUC_THUOC", username, `Tài khoản ${number}`, `${username}@example.invalid`, ""]);
      }
      if (count === 1) {
        sheet.getCell("E2").value = "Người nhận đã sửa trong bản nháp";
        sheet.getCell("G2").value = "0900000001";
      }
      const file = new File([new Uint8Array(await book.xlsx.writeBuffer())], "tai-khoan.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const before = await h.prisma.user.count();
      const form = new FormData(); form.append("file", file, file.name);
      const response = await fetch(`${h.base}/api/v1/users/import/preview`, { method: "POST", headers: { authorization: `Bearer ${h.adminToken}`, "Idempotency-Key": randomUUID() }, body: form });
      assert.equal(response.status, 201);
      const preview = await response.json() as { importId: string; validRows: number; invalidRows: number; rows: { username: string; fullName: string; phone: string }[] };
      assert.equal(preview.validRows, count); assert.equal(preview.invalidRows, 0);
      assert.equal(preview.rows[0]!.username, `${prefix}007`);
      if (count === 1) { assert.equal(preview.rows[0]!.fullName, "Người nhận đã sửa trong bản nháp"); assert.equal(preview.rows[0]!.phone, "0900000001"); }
      assert.equal(await h.prisma.user.count(), before);
      const confirmed = await h.request("POST", `users/import/${preview.importId}/confirm`, h.adminToken, {});
      assert.equal(confirmed.status, 200);
      assert.equal(await h.prisma.user.count({ where: { username: { startsWith: prefix } } }), count);
      assert.equal((await h.request("POST", `users/import/${preview.importId}/confirm`, h.adminToken, {})).status, 200);
      assert.equal(await h.prisma.user.count(), before + count);
    }
  } finally { await h.app.close(); }
});
