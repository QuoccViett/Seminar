import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import AdminLayout from "../../layouts/AdminLayout";
import UnitLayout from "../../layouts/UnitLayout";

const auth = vi.hoisted(() => ({ user: { role: "ADMIN", fullName: "Quản trị viên" }, logout: vi.fn() }));
vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("../../services/notificationService", () => ({ getUnreadCount: vi.fn().mockResolvedValue({ count: 0 }) }));
vi.mock("../../services/visiblePolling", () => ({ startVisiblePolling: () => () => {} }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("AdminLayout đưa vùng nội dung về đầu trang khi chuyển sang chức năng khác", () => {
  auth.user = { role: "ADMIN", fullName: "Quản trị viên" };
  render(
    <MemoryRouter initialEntries={["/admin/records"]}>
      <Routes>
        <Route element={<AdminLayout />}>
          <Route path="/admin/records" element={<div>Màn Xử lý Hồ sơ</div>} />
          <Route path="/admin/audit-log" element={<div>Màn Lịch sử thao tác</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

  const content = document.getElementById("workspace-content");
  content.scrollTo = vi.fn();
  content.scrollTop = 820;

  fireEvent.click(screen.getByText("Lịch sử thao tác"));

  expect(screen.getByText("Màn Lịch sử thao tác")).toBeInTheDocument();
  expect(content.scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: "instant" });
  expect(content.scrollTop).toBe(0);
});

test("UnitLayout đưa vùng nội dung về đầu trang khi chuyển sang chức năng khác", () => {
  auth.user = { role: "UNIT", fullName: "Đơn vị 01" };
  render(
    <MemoryRouter initialEntries={["/unit/records"]}>
      <Routes>
        <Route element={<UnitLayout />}>
          <Route path="/unit/records" element={<div>Màn Hồ sơ tự chấm</div>} />
          <Route path="/unit/profile" element={<div>Màn Hồ sơ cá nhân</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

  const content = document.getElementById("workspace-content");
  content.scrollTo = vi.fn();
  content.scrollTop = 640;

  fireEvent.click(screen.getByText("Hồ sơ cá nhân"));

  expect(screen.getByText("Màn Hồ sơ cá nhân")).toBeInTheDocument();
  expect(content.scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: "instant" });
  expect(content.scrollTop).toBe(0);
});
