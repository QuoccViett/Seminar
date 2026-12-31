import { cleanup, fireEvent, render as renderDom, screen, waitFor, within } from "@testing-library/react";
import { ConfigProvider, Modal, message } from "antd";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import AdminUnits from "../../../pages/admin/AdminUnits";
import { unitService } from "../../../services/unitService";
import { authService } from "../../../services/authService";

vi.mock("../../../services/unitService", () => ({
  unitService: { getUnits: vi.fn(), getUnitUsers: vi.fn(), createUnit: vi.fn(), updateUnit: vi.fn(), handoverUnit: vi.fn() },
}));
vi.mock("../../../services/authService", () => ({
  authService: { getVneidConfig: vi.fn() },
}));

const testTheme = { token: { motion: false } };
function render(component) {
  return renderDom(<ConfigProvider theme={testTheme}>{component}</ConfigProvider>);
}

beforeEach(() => {
  ConfigProvider.config({ theme: testTheme });
  unitService.getUnits.mockResolvedValue({
    items: [
      {
        id: "unit-1",
        code: "DV01",
        name: "Đơn vị 01",
        unitType: "DON_VI_TRUC_THUOC",
        sortOrder: 1,
        isActive: true,
        accountCount: 2,
        activeUser: { id: "u-active", username: "coso01_b", fullName: "Cán bộ B", isActive: true, vneidSubject: "vneid-demo-02", vneidLevel: 2 },
      },
    ],
    total: 1,
  });
  unitService.getUnitUsers.mockResolvedValue({
    items: [
      { id: "u-active", username: "coso01_b", fullName: "Cán bộ B", isActive: true },
      { id: "u-old", username: "coso01_a", fullName: "Cán bộ A", isActive: false, vneidSubject: "vneid-demo-01", vneidLevel: 2 },
    ],
    total: 2,
  });
  authService.getVneidConfig.mockResolvedValue({
    enabled: true,
    mode: "mock",
    demoAccounts: [
      { subject: "vneid-demo-07", citizenId: "079201000007", fullName: "Huỳnh Tấn Phát", level: 2, linked: false },
    ],
  });
  unitService.handoverUnit.mockResolvedValue({
    unitId: "unit-1",
    mode: "NEW_ACCOUNT",
    activeUser: { id: "u-new", username: "coso01_c", fullName: "Cán bộ C", isActive: true },
  });
});

afterEach(async () => {
  Modal.destroyAll();
  message.destroy();
  cleanup();
  await waitFor(() => expect(document.querySelector(".ant-modal-root")).toBeNull());
  vi.resetAllMocks();
});

test("hiển thị người phụ trách hiện tại kèm VNeID và gửi bàn giao cấp tài khoản mới", async () => {
  render(<AdminUnits />);
  expect(await screen.findByText("Cán bộ B")).toBeInTheDocument();
  expect(screen.getByText("VNeID mức 2")).toBeInTheDocument();
  expect(screen.getByText("2 tài khoản lịch sử")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: /Bàn giao/u }));
  const dialog = within(await screen.findByRole("dialog", { name: /Bàn giao người phụ trách/u }));
  expect(await dialog.findByText(/Người phụ trách hiện tại: Cán bộ B/u)).toBeInTheDocument();

  fireEvent.change(dialog.getByLabelText("Tên đăng nhập mới"), { target: { value: "coso01_c" } });
  fireEvent.change(dialog.getByLabelText("Họ và tên cán bộ tiếp nhận"), { target: { value: "Cán bộ C" } });
  fireEvent.click(dialog.getByRole("button", { name: "Xác nhận bàn giao" }));

  await waitFor(() =>
    expect(unitService.handoverUnit).toHaveBeenCalledWith(
      "unit-1",
      expect.objectContaining({ mode: "NEW_ACCOUNT", username: "coso01_c", fullName: "Cán bộ C" }),
    ),
  );
});
