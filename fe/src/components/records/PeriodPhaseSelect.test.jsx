import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConfigProvider } from "antd";
import { afterEach, expect, test, vi } from "vitest";
import PeriodPhaseSelect from "./PeriodPhaseSelect";

afterEach(cleanup);
const options = [
  { phase: "SELF_EVAL", allowed: false, message: "Không được chuyển lùi" },
  { phase: "FIRST_REVIEW", allowed: false, message: "Không được chuyển lùi" },
  { phase: "SUPPLEMENT", allowed: false },
  { phase: "FINAL_REVIEW", allowed: false, message: "Còn hồ sơ đang bổ sung" },
  { phase: "CLOSED", allowed: false, message: "Cần chốt mọi hồ sơ" },
];
const mount = (props) => render(<ConfigProvider theme={{ token: { motion: false } }}><PeriodPhaseSelect phase="SUPPLEMENT" options={options} {...props} /></ConfigProvider>);
const open = () => fireEvent.mouseDown(screen.getByRole("combobox", { name: "Giai đoạn muốn chuyển" }));

test("hiển thị và đánh dấu giai đoạn hiện tại ngay cả khi mọi bước đều đang khóa", async () => {
  const change = vi.fn();
  const view = mount({ onChange: change });
  expect(view.container.querySelector(".phase-current-label")).toHaveTextContent("Bổ sungHiện tại");
  open();
  await screen.findByText("Bổ sung", { selector: ".phase-option-content > span" });
  const current = document.querySelector(".phase-transition-options .phase-option-current");
  expect(current).toHaveTextContent("Bổ sungHiện tại");
  expect(current).toHaveClass("ant-select-item-option-selected", "ant-select-item-option-disabled");
  fireEvent.click(current);
  expect(change).not.toHaveBeenCalled();
  const locked = document.querySelector('[title="Còn hồ sơ đang bổ sung"]');
  expect(locked).toHaveTextContent("Đang khóa");
  fireEvent.click(locked);
  expect(change).not.toHaveBeenCalled();
});

test("chỉ chọn được giai đoạn máy chủ cho phép và ghi rõ có thể chuyển", async () => {
  const change = vi.fn();
  mount({ onChange: change, options: options.map((option) => option.phase === "FINAL_REVIEW" ? { ...option, allowed: true, message: "Có thể chuyển" } : option) });
  open();
  const label = await screen.findByText("Thẩm định cuối", { selector: ".phase-option-content > span" });
  const allowed = label.closest(".ant-select-item-option");
  expect(allowed).toHaveClass("phase-option-available");
  expect(allowed).not.toHaveClass("ant-select-item-option-disabled");
  expect(allowed).toHaveTextContent("Có thể chuyển");
  fireEvent.click(allowed);
  expect(change).toHaveBeenCalledWith("FINAL_REVIEW", expect.objectContaining({ value: "FINAL_REVIEW" }));
});

test("bổ sung Thiết lập vào danh sách để vẫn nhận biết được giai đoạn đầu", () => {
  const view = mount({ phase: "SETUP" });
  expect(view.container.querySelector(".phase-current-label")).toHaveTextContent("Thiết lậpHiện tại");
  open();
  expect(document.querySelector(".phase-option-current")).toHaveTextContent("Thiết lậpHiện tại");
});
