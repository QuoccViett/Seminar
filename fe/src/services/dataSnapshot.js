/** Giữ lại object/mảng cũ khi JSON không đổi, kể cả khi thứ tự khóa object khác nhau.
 * Nhánh đổi được thay riêng để bảng/biểu đồ còn lại giữ nguyên dữ liệu và trạng thái.
 */
export function reconcileData(previous, next) {
  if (Object.is(previous, next)) return previous;
  if (!previous || !next || typeof previous !== "object" || typeof next !== "object" || Array.isArray(previous) !== Array.isArray(next)) return next;

  const keys = Object.keys(next);
  let unchanged = Object.keys(previous).length === keys.length;
  const entries = keys.map((key) => {
    const value = reconcileData(previous[key], next[key]);
    if (!Object.hasOwn(previous, key) || !Object.is(value, previous[key])) unchanged = false;
    return [key, value];
  });
  if (unchanged) return previous;
  return Array.isArray(next) ? entries.map(([, value]) => value) : Object.fromEntries(entries);
}
