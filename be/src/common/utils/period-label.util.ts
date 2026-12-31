/** Ghép tiền tố "Kỳ"/"kỳ" vào câu thông báo nhưng không lặp khi tên kỳ đã bắt đầu bằng chữ Kỳ
 * Ví dụ tên "Kỳ kiểm thử 2011" chỉ hiển thị một lần chữ Kỳ; tên "2026" được ghép thành "Kỳ 2026"
 */
export function periodLabel(name: string, lowercase = false): string {
  const trimmed = name.trim();
  if (/^kỳ(\s|$)/iu.test(trimmed)) return trimmed;
  return `${lowercase ? "kỳ" : "Kỳ"} ${trimmed}`;
}
