import { UnprocessableEntityException } from "@nestjs/common";
import { inflateRawSync } from "node:zlib";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 25 * 1024 * 1024;
function importError(status: number, code: string, message: string) {
  return new UnprocessableEntityException({ statusCode: status, code, message, details: [] });
}

/** Kiểm tra cấu trúc ZIP trước khi thư viện bảng tính giải nén nội dung
 * Đầu vào là byte XLSX đã bị giới hạn kích thước nén; đầu ra là chấp nhận hoặc lỗi tiếng Việt an toàn
 * Từ chối ZIP mã hóa, ZIP64, macro, liên kết ngoài, kích thước khai báo sai và dữ liệu thực giải nén vượt 25 MiB
 * Giải nén từng thành phần có giới hạn nhằm bảo vệ tiến trình khỏi tệp nén phình bất thường
 */
export function inspectXlsxArchive(buffer: Buffer): void {
  let footer = -1;
  for (let offset = Math.max(0, buffer.length - 65_557); offset <= buffer.length - 22; offset += 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) footer = offset;
  }
  if (footer < 0) throw importError(422, "INVALID_XLSX", "Tệp Excel bị hỏng hoặc không đúng định dạng XLSX.");
  const entries = buffer.readUInt16LE(footer + 10);
  const diskEntries = buffer.readUInt16LE(footer + 8);
  const diskNumber = buffer.readUInt16LE(footer + 4);
  const directorySize = buffer.readUInt32LE(footer + 12);
  const directoryOffset = buffer.readUInt32LE(footer + 16);
  if (!entries || entries > 200 || diskEntries !== entries || diskNumber !== 0 || directoryOffset + directorySize > footer) throw importError(422, "INVALID_XLSX", "Cấu trúc tệp Excel không hợp lệ hoặc có quá nhiều thành phần.");
  let offset = directoryOffset;
  let expandedSize = 0;
  for (let index = 0; index < entries; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) throw importError(422, "INVALID_XLSX", "Danh mục thành phần trong tệp Excel không hợp lệ.");
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const compressed = buffer.readUInt32LE(offset + 20);
    const expanded = buffer.readUInt32LE(offset + 24);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    if ((flags & 1) !== 0) throw importError(422, "ENCRYPTED_XLSX", "Tệp Excel có đặt mật khẩu hoặc mã hóa nên không thể nhập.");
    if (![0, 8].includes(method) || compressed === 0xffffffff || expanded === 0xffffffff) throw importError(422, "INVALID_XLSX", "Tệp Excel dùng kiểu nén không được hỗ trợ.");
    if (expanded > MAX_EXPANDED_BYTES || compressed > MAX_FILE_BYTES) throw importError(422, "XLSX_EXPANDED_TOO_LARGE", "Kích thước tệp sau giải nén vượt quá giới hạn 25 MiB.");
    const nameStart = offset + 46;
    const name = buffer.toString("utf8", nameStart, nameStart + nameLength);
    if (/vbaproject\.bin|externalLinks/i.test(name)) throw importError(422, "MACRO_NOT_ALLOWED", "Tệp Excel có macro hoặc liên kết ngoài không được phép.");
    if (localOffset + 30 > directoryOffset || buffer.readUInt32LE(localOffset) !== 0x04034b50) throw importError(422, "INVALID_XLSX", "Tệp Excel có mục dữ liệu không hợp lệ.");
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    if (dataStart + compressed > directoryOffset) throw importError(422, "INVALID_XLSX", "Tệp Excel có vùng dữ liệu vượt khỏi cấu trúc ZIP.");
    const compressedData = buffer.subarray(dataStart, dataStart + compressed);
    let actualSize: number;
    try {
      actualSize = method === 0 ? compressedData.length : inflateRawSync(compressedData, { maxOutputLength: Math.max(1, MAX_EXPANDED_BYTES - expandedSize) }).length;
    } catch {
      throw importError(422, "XLSX_EXPANDED_TOO_LARGE", "Tệp Excel bị hỏng hoặc vượt quá giới hạn sau giải nén.");
    }
    if (actualSize !== expanded) throw importError(422, "INVALID_XLSX", "Kích thước thành phần trong tệp Excel không nhất quán.");
    expandedSize += actualSize;
    offset = nameStart + nameLength + extraLength + commentLength;
    if (offset > directoryOffset + directorySize || expandedSize > MAX_EXPANDED_BYTES) throw importError(422, "XLSX_EXPANDED_TOO_LARGE", "Kích thước tệp sau giải nén vượt quá giới hạn 25 MiB.");
  }
}

