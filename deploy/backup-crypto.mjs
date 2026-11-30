import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { lstat, mkdir, open, readdir, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep, dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import { Writable } from "node:stream";

const [mode, sourceArg, targetArg] = process.argv.slice(2);
const encodedKey = process.env.BACKUP_ENCRYPTION_KEY || "";
if (!["encrypt", "decrypt"].includes(mode) || !sourceArg || !targetArg || !/^[A-Za-z0-9+/]{43}=$/.test(encodedKey)) throw new Error("Cần encrypt|decrypt, thư mục nguồn/đích và BACKUP_ENCRYPTION_KEY base64 32 byte");
const key = Buffer.from(encodedKey, "base64");
if (key.length !== 32 || key.toString("base64") !== encodedKey) throw new Error("Khóa backup không hợp lệ");
const source = resolve(sourceArg); const target = resolve(targetArg);
if (source === target || source.startsWith(target + sep) || target.startsWith(source + sep)) throw new Error("Nguồn và đích backup phải độc lập");
const MAGIC = Buffer.from("SEMBKP01");
const entries = [];
async function walk(directory) {
  if ((await lstat(directory)).isSymbolicLink()) throw new Error("Không nhận symlink");
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error("Không nhận symlink");
    if (entry.isDirectory()) await walk(path);
    else if (entry.isFile()) entries.push(path);
    else throw new Error("Đối tượng backup không hợp lệ");
  }
}
async function decryptedStream(path, context, destination) {
  const info = await stat(path);
  if (info.size < 36) throw new Error("Backup không hợp lệ");
  const handle = await open(path, "r"); const header = Buffer.alloc(20); const tag = Buffer.alloc(16);
  try { await handle.read(header, 0, 20, 0); await handle.read(tag, 0, 16, info.size - 16); } finally { await handle.close(); }
  if (!header.subarray(0, 8).equals(MAGIC)) throw new Error("Backup không hợp lệ");
  const decipher = createDecipheriv("aes-256-gcm", key, header.subarray(8));
  decipher.setAAD(Buffer.from(context)); decipher.setAuthTag(tag);
  if (info.size === 36) { decipher.end(); await pipeline(decipher, destination); }
  else await pipeline(createReadStream(path, { start: 20, end: info.size - 17 }), decipher, destination);
}
try {
  await walk(source);
  await mkdir(target, { mode: 0o700 }); // Từ chối ghi đè hoặc trộn vào bản sao lưu có sẵn.
  for (const path of entries) {
    const name = relative(source, path);
    if (name.startsWith("..") || isAbsolute(name)) throw new Error("Đường dẫn không hợp lệ");
    const destination = resolve(target, name);
    if (!destination.startsWith(target + sep)) throw new Error("Đường dẫn ngoài backup");
    const context = name.replaceAll("\\", "/");
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    if (mode === "encrypt") {
      const iv = randomBytes(12); const cipher = createCipheriv("aes-256-gcm", key, iv); cipher.setAAD(Buffer.from(context));
      const header = Buffer.concat([MAGIC, iv]);
      const handle = await open(destination, "wx", 0o600); await handle.write(header); await handle.close();
      await pipeline(createReadStream(path), cipher, createWriteStream(destination, { flags: "a", mode: 0o600 }));
      const tagHandle = await open(destination, "a"); try { await tagHandle.write(cipher.getAuthTag()); } finally { await tagHandle.close(); }
      const originalHash = createHash("sha256"); await pipeline(createReadStream(path), originalHash);
      const restoredHash = createHash("sha256");
      await decryptedStream(destination, context, restoredHash);
      if (originalHash.digest("hex") !== restoredHash.digest("hex")) throw new Error("Backup không khớp bytes");
    } else {
      // Xác minh GCM trước khi tạo plaintext: sai khóa không ghi dữ liệu chưa xác thực ra đĩa.
      await decryptedStream(path, context, new Writable({ write(_chunk, _encoding, callback) { callback(); } }));
      await decryptedStream(path, context, createWriteStream(destination, { flags: "wx", mode: 0o600 }));
    }
  }
  console.log(JSON.stringify({ mode, files: entries.length, verified: true }));
} catch { console.error("Backup mã hóa chưa hoàn tất; giữ nguyên nguồn, không dùng đích chưa xác minh."); process.exitCode = 1; }
