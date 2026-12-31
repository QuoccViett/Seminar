import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import AppPagination from "../../../components/common/AppPagination";
import PaginatedTable from "../../../components/common/PaginatedTable";

afterEach(cleanup);

test.each([0, 1, 10])("ẩn phân trang khi có %i bản ghi", (total) => {
  render(<AppPagination total={total} />);
  expect(screen.queryByRole("navigation")).toBeNull();
});

test("hai trang chỉ hiện các số trang hợp lệ; khóa mũi tên ở trang đầu", () => {
  render(<AppPagination total={11} />);
  expect(screen.getByRole("button", { name: "Trang 1" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("button", { name: "Trang 2" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Trang 3" })).toBeNull();
  expect(screen.getByLabelText("Về trang đầu")).toBeDisabled();
  expect(screen.getByLabelText("Trang trước")).toBeDisabled();
  expect(screen.queryByRole("combobox")).toBeNull();
});

test("giữ ba số liền nhau và bốn mũi tên có đúng đích", () => {
  const change = vi.fn();
  const { rerender } = render(<AppPagination current={5} total={100} onChange={change} />);
  expect(screen.getAllByRole("button").filter((button) => /^\d+$/.test(button.textContent)).map((button) => button.textContent)).toEqual(["4", "5", "6"]);
  for (const [label, target] of [["Về trang đầu", 1], ["Trang trước", 4], ["Trang tiếp theo", 6], ["Đến trang cuối", 10]]) {
    fireEvent.click(screen.getByLabelText(label));
    expect(change).toHaveBeenLastCalledWith(target, 10);
  }
  rerender(<AppPagination current={10} total={100} onChange={change} />);
  expect(screen.getByLabelText("Trang tiếp theo")).toBeDisabled();
  expect(screen.getByLabelText("Đến trang cuối")).toBeDisabled();
  expect(screen.getByLabelText("Trang 8")).toBeEnabled();
  expect(screen.getByLabelText("Trang 10")).toHaveAttribute("aria-current", "page");
});

test("tổng giảm: chỉ yêu cầu lại trang hợp lệ sau khi tải xong", async () => {
  const change = vi.fn();
  const { rerender } = render(<AppPagination current={3} total={0} loading onChange={change} />);
  expect(change).not.toHaveBeenCalled();
  rerender(<AppPagination current={3} total={10} onChange={change} />);
  await waitFor(() => expect(change).toHaveBeenCalledWith(1, 10));
  expect(screen.queryByRole("navigation")).toBeNull();
});

const columns = [{ title: "Tên", dataIndex: "name" }];
const rows = Array.from({ length: 25 }, (_, index) => ({ id: index, name: `Dòng ${index + 1}` }));

test("bảng danh sách chia đúng 10 dòng và chuyển tới trang cuối", () => {
  render(<PaginatedTable rowKey="id" columns={columns} dataSource={rows} />);
  expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(11);
  expect(screen.queryByText("Dòng 11")).toBeNull();
  fireEvent.click(screen.getByLabelText("Đến trang cuối"));
  expect(screen.getByText("Dòng 25")).toBeInTheDocument();
  expect(screen.queryByText("Dòng 1")).toBeNull();
  expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(6);
});

test("bảng dùng API không cắt lần hai dữ liệu trang 2 và gửi đúng trang đích", () => {
  const change = vi.fn();
  render(<PaginatedTable rowKey="id" columns={columns} dataSource={rows.slice(10, 20)} pagination={{ current: 2, total: 25, onChange: change }} />);
  expect(screen.getByText("Dòng 11")).toBeInTheDocument();
  expect(screen.getByText("Dòng 20")).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText("Trang tiếp theo"));
  expect(change).toHaveBeenCalledWith(3, 10);
});

test("chuyển trang cuộn về đầu bảng và giữ đầu bảng sau khi dữ liệu API tải xong", () => {
  const scrollIntoView = vi.fn();
  Element.prototype.scrollIntoView = scrollIntoView;
  const change = vi.fn();
  const { rerender } = render(
    <PaginatedTable rowKey="id" columns={columns} dataSource={rows.slice(0, 10)} loading={false} pagination={{ current: 1, total: 25, onChange: change }} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Trang 2" }));
  expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: "start" }));
  scrollIntoView.mockClear();
  rerender(<PaginatedTable rowKey="id" columns={columns} dataSource={rows.slice(0, 10)} loading pagination={{ current: 2, total: 25, onChange: change }} />);
  expect(scrollIntoView).not.toHaveBeenCalled();
  rerender(<PaginatedTable rowKey="id" columns={columns} dataSource={rows.slice(10, 12)} loading={false} pagination={{ current: 2, total: 25, onChange: change }} />);
  expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: "start" }));
});
