import { lstat, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { resolve, relative, sep } from "node:path";
import process from "node:process";
import console from "node:console";
import { isSealed, openSealedData, sealData } from "../dist/common/security/sealed-data.js";

// Chạy khi API/worker đã dừng và đã có backup; không đổi metadata/key của DB.
const apply = process.argv.includes("--apply");
const key = process.env.STORAGE_ENCRYPTION_KEY;
if (!key) throw new Error("Cần STORAGE_ENCRYPTION_KEY");
const roots = [["evidence", process.env.STORAGE_LOCAL_DIR || "/app/.private-storage"], ["report", process.env.REPORT_EXPORT_DIR || "/app/storage/report-exports"]];
const files = [];
async function walk(root, dir, type) {
  const info = await lstat(dir);
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("Kho không được chứa symlink");
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (!path.startsWith(root + sep)) throw new Error("Đường dẫn ngoài kho");
    if (entry.isSymbolicLink()) throw new Error("Kho không được chứa symlink");
    if (entry.isDirectory()) { await walk(root, path, type); continue; }
    if (!entry.isFile()) throw new Error("Kho có đối tượng không hỗ trợ");
    const name = relative(root, path).replaceAll("\\", "/");
    const known = type === "evidence" ? /^(pending|final)\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(name) : /^[0-9a-f-]{36}\/[0-9a-f-]{36}-(summary-all-units|unit-appraisal-minutes)-\d+\.(xlsx|pdf|docx)$/.test(name);
    if (!known) continue; // Giữ nguyên tệp khác, không xóa hoặc diễn giải credential/backup.
    const context = `${type}:${name}`;
    const bytes = await readFile(path);
    if (isSealed(bytes)) { openSealedData(bytes, key, context); continue; }
    files.push({ path, context, bytes });
  }
}
try {
  for (const [type, directory] of roots) {
    const root = resolve(directory);
    try { await walk(root, root, type); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  for (const file of files) {
    const encrypted = sealData(file.bytes, key, file.context);
    if (!openSealedData(encrypted, key, file.context).equals(file.bytes)) throw new Error("Không đối chiếu được bytes");
    if (apply) {
      const temp = `${file.path}.encrypting`;
      await writeFile(temp, encrypted, { flag: "wx", mode: 0o600 });
      await rename(temp, file.path);
    }
  }
  console.log(JSON.stringify({ mode: apply ? "applied" : "dry-run", files: files.length, verified: true }));
} catch { console.error("Chuyển kho mã hóa chưa hoàn tất; giữ API/worker dừng và kiểm bản sao lưu."); process.exitCode = 1; }
