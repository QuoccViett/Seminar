import { expect, test } from "vitest";
import { reconcileData } from "../../services/dataSnapshot";

test("snapshot JSON giống nhau giữ nguyên dữ liệu cũ dù thứ tự khóa khác nhau", () => {
  const previous = { overview: { total: 2, finalized: 1 }, items: [{ id: "a", score: 0 }], optional: null };
  const response = { optional: null, items: [{ score: 0, id: "a" }], overview: { finalized: 1, total: 2 } };
  expect(reconcileData(previous, response)).toBe(previous);
});

test("số liệu đổi chỉ thay nhánh liên quan, giữ dữ liệu bảng và hàng còn lại", () => {
  const previous = { overview: { total: 2 }, items: [{ id: "a", score: 0 }, { id: "b", score: 1 }] };
  const result = reconcileData(previous, { overview: { total: 3 }, items: [{ id: "a", score: 0 }, { id: "b", score: 1 }] });
  expect(result.overview.total).toBe(3);
  expect(result.items).toBe(previous.items);
  const changedRow = reconcileData(previous, { overview: { total: 2 }, items: [{ id: "a", score: 2 }, { id: "b", score: 1 }] });
  expect(changedRow.items[0].score).toBe(2);
  expect(changedRow.items[1]).toBe(previous.items[1]);
});

test("không giữ dữ liệu đã xóa, giá trị null hoặc thứ tự xếp hạng cũ", () => {
  const previous = { optional: "cũ", removed: 1, items: ["a", "b"] };
  expect(reconcileData(previous, { optional: null, items: ["b", "a"] })).toEqual({ optional: null, items: ["b", "a"] });
  expect(reconcileData(previous.items, [])).toEqual([]);
});
