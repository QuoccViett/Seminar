import { useRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import BackToTop from "../../../components/common/BackToTop";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function ScrollLayout() {
  const targetRef = useRef(null);
  return <><main ref={targetRef} data-testid="content"><input aria-label="Nội dung đang nhập" defaultValue="Nháp" /></main><BackToTop targetRef={targetRef} /></>;
}

test("hiện khi cuộn sâu trong vùng nội dung, cuộn đúng vùng đó và giữ nháp", () => {
  render(<ScrollLayout />);
  const content = screen.getByTestId("content");
  content.scrollTo = vi.fn();
  expect(screen.queryByRole("button", { name: "Lên đầu trang" })).toBeNull();
  fireEvent.scroll(content, { target: { scrollTop: 600 } });
  fireEvent.click(screen.getByRole("button", { name: "Lên đầu trang" }));
  expect(content.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
  expect(screen.getByRole("textbox", { name: "Nội dung đang nhập" })).toHaveValue("Nháp");
  fireEvent.scroll(content, { target: { scrollTop: 0 } });
  expect(screen.queryByRole("button", { name: "Lên đầu trang" })).toBeNull();
});

test("tôn trọng lựa chọn giảm chuyển động khi lên đầu trang", () => {
  const matchMedia = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ ...matchMedia(query), ...(query === "(prefers-reduced-motion: reduce)" ? { matches: true } : {}) }));
  render(<ScrollLayout />);
  const content = screen.getByTestId("content");
  content.scrollTo = vi.fn();
  fireEvent.scroll(content, { target: { scrollTop: 600 } });
  fireEvent.click(screen.getByRole("button", { name: "Lên đầu trang" }));
  expect(content.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "auto" });
});
