import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { NoteContent } from "../../../components/records/NoteEditor";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test("diễn giải HTML cũ hiển thị đoạn văn và chữ đậm, không lộ thẻ", () => {
  const view = render(<NoteContent value="<p>Đã triển khai <strong>quán triệt nghị quyết và chủ trương</strong>; kết quả và tiến độ được tổng hợp trong báo cáo của Đơn vị mẫu 11 — Khối nghiệp vụ.</p>" />);
  expect(screen.getByText("quán triệt nghị quyết và chủ trương").tagName).toBe("STRONG");
  expect(view.container).toHaveTextContent("Đã triển khai quán triệt nghị quyết và chủ trương; kết quả và tiến độ được tổng hợp trong báo cáo của Đơn vị mẫu 11 — Khối nghiệp vụ.");
  expect(view.container.textContent).not.toContain("<p>");
  expect(view.container.textContent).not.toContain("<strong>");
});

test("giữ xuống dòng, danh sách và ký tự đã mã hóa trong HTML", () => {
  const view = render(<NoteContent value="<section><p>A &amp; B</p><p>Dòng một<br>Dòng hai</p><ul><li>Mục 1</li><li><em>Mục 2</em></li></ul></section>" />);
  expect(screen.getByText("A & B")).toBeInTheDocument();
  expect(view.container.querySelectorAll("p")).toHaveLength(2);
  expect(view.container.querySelectorAll("br")).toHaveLength(1);
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  expect(screen.getByText("Mục 2").tagName).toBe("EM");
  expect(view.container.querySelector("section")).toBeNull();
});

test("văn bản và Markdown hiện có vẫn giữ định dạng, dấu so sánh được giữ nguyên", () => {
  render(<NoteContent value={"**Đậm**\n_Nghiêng_\n- Mục\nĐiểm < 5 và > 2"} />);
  expect(screen.getByText("Đậm").tagName).toBe("STRONG");
  expect(screen.getByText("Nghiêng").tagName).toBe("EM");
  expect(screen.getByText("• Mục")).toBeInTheDocument();
  expect(screen.getByText("Điểm < 5 và > 2")).toBeInTheDocument();
});

test("loại bỏ nội dung thực thi, tài nguyên ngoài và thuộc tính từ HTML", () => {
  const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
  const view = render(<NoteContent value={'<p onclick="alert(1)" style="color:red">Nội dung an toàn</p><script>alert(1)</script><style>body{display:none}</style><img src="https://example.invalid/tracker" onerror="alert(1)"><iframe src="https://example.invalid/"></iframe><svg onload="alert(1)"><text>Ẩn</text></svg><a href="javascript:alert(1)">Nhãn liên kết</a>'} />);
  const paragraph = screen.getByText("Nội dung an toàn");
  expect(paragraph).not.toHaveAttribute("onclick");
  expect(paragraph).not.toHaveAttribute("style");
  expect(view.container.querySelector("script, style, img, iframe, svg, a")).toBeNull();
  expect(screen.getByText("Nhãn liên kết")).toBeInTheDocument();
  fireEvent.click(paragraph);
  expect(alert).not.toHaveBeenCalled();
  expect(view.container.textContent).not.toContain("alert(1)");
});
