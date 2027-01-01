import { cleanup, fireEvent, render as renderDom, screen, waitFor, within } from "@testing-library/react";
import { ConfigProvider, Modal, message } from "antd";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import AdminUsers from "../../../pages/admin/AdminUsers";
import { userService } from "../../../services/userService";
import { unitService } from "../../../services/unitService";

vi.mock("../../../services/userService", () => ({ userService: { getUsers: vi.fn(), getCredentialStatus: vi.fn(), previewImport: vi.fn(), confirmImport: vi.fn(), resetPassword: vi.fn(), resendCredentialEmail: vi.fn(), createUser: vi.fn(), updateUser: vi.fn(), downloadImportTemplate: vi.fn() } }));
vi.mock("../../../services/unitService", () => ({ unitService: { getUnits: vi.fn() } }));

// JSDOM không hoàn thành CSS transition của modal tĩnh; tắt chuyển động để dọn React root thật.
const testTheme = { token: { motion: false } };
function render(component) { return renderDom(<ConfigProvider theme={testTheme}>{component}</ConfigProvider>); }

beforeEach(() => {
  ConfigProvider.config({ theme: testTheme });
  userService.getUsers.mockResolvedValue({ items: [{ id: "user", username: "tai-khoan", fullName: "Tài khoản kiểm thử", role: "UNIT", isActive: true }], total: 1 });
  unitService.getUnits.mockResolvedValue({ items: [], total: 0 });
});
afterEach(async () => {
  Modal.destroyAll(); message.destroy(); cleanup();
  await waitFor(() => expect(document.querySelector(".ant-modal-root")).toBeNull());
  vi.resetAllMocks();
});

/** Kiểm DOM thật của bảng và modal, gồm lý do chưa gửi mà không đổi payload định danh của API */
test("sửa tài khoản khóa vai trò và đơn vị, chỉ gửi thông tin liên hệ", async () => {
  userService.getUsers.mockResolvedValue({ items: [{ id: "user", username: "tai-khoan", fullName: "Tài khoản kiểm thử", role: "UNIT", unitId: "unit", unit: { id: "unit", code: "DV01", name: "Đơn vị 01" }, isActive: true }], total: 1 });
  userService.updateUser.mockResolvedValue({});
  render(<AdminUsers />);
  fireEvent.click(await screen.findByRole("button", { name: /Sửa/u }));
  const dialog = within(await screen.findByRole("dialog", { name: "Sửa tài khoản" }));
  expect(dialog.getByRole("combobox", { name: "Vai trò" })).toBeDisabled();
  expect(dialog.getByRole("combobox", { name: "Đơn vị" })).toBeDisabled();
  expect(dialog.getByText("DV01 — Đơn vị 01")).toBeInTheDocument();
  fireEvent.change(dialog.getByRole("textbox", { name: "Họ và tên" }), { target: { value: "Họ tên mới" } });
  fireEvent.click(dialog.getByRole("button", { name: "Lưu", exact: true }));
  await waitFor(() => expect(userService.updateUser).toHaveBeenCalledWith("user", { fullName: "Họ tên mới", email: null, phone: null }));
});

test("tài khoản có vai trò và trạng thái kênh bằng tiếng Việt", async () => {
  userService.getCredentialStatus.mockResolvedValue({ status: "QUEUED", allRequiredChannelsSent: false, channels: [{ channel: "EMAIL", status: "PENDING", errorCode: "EMAIL_UNCONFIRMED" }, { channel: "WEB_PUSH", status: "SKIPPED", errorCode: "NO_SUBSCRIPTION" }] });
  render(<AdminUsers />);
  expect(await screen.findByRole("cell", { name: "Đơn vị tự chấm", exact: true })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Trạng thái gửi", exact: true }));
  await screen.findByText("Email: Đang chờ xử lý · Chưa xác nhận địa chỉ email nhận thông tin đăng nhập");
  expect(screen.getByText("Thông báo trình duyệt: Đã bỏ qua · Chưa đăng ký thiết bị nhận thông báo")).toBeInTheDocument();
  expect(screen.queryByText(/EMAIL_UNCONFIRMED|NO_SUBSCRIPTION|WEB_PUSH/u)).toBeNull();
  expect(userService.getCredentialStatus).toHaveBeenCalledWith("user");
});

/** Một lỗi preview phải chỉ đúng cột bằng tên tiếng Việt và giữ confirm bị khóa */
test("preview import hiển thị tên trường và nội dung lỗi thay mã parser", async () => {
  userService.previewImport.mockResolvedValue({ importId: "import", expiresAt: "2026-11-25T10:00:00Z", totalRows: 1, validRows: 0, invalidRows: 1, rows: [{ rowNumber: 2, unitCode: "DV001", unitName: "Đơn vị", username: "taikhoan", fullName: "Tài khoản", email: "", phone: "", errors: [{ code: "REQUIRED", field: "email", message: "email là bắt buộc." }] }] });
  const view = render(<AdminUsers />);
  fireEvent.click(await screen.findByRole("button", { name: /Import Excel/u }));
  const input = view.baseElement.querySelector('input[type="file"]');
  fireEvent.change(input, { target: { files: [new File(["fixture"], "tai-khoan.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })] } });
  await waitFor(() => expect(screen.getByRole("button", { name: "Xem trước và kiểm tra" })).not.toBeDisabled());
  fireEvent.click(screen.getByRole("button", { name: "Xem trước và kiểm tra" }));
  expect(await screen.findByText("Email: Email là bắt buộc.", { exact: false })).toBeInTheDocument();
  expect(screen.queryByText("REQUIRED")).toBeNull();
  expect(screen.getByRole("button", { name: "Xác nhận tạo tài khoản" })).toBeDisabled();
  expect(userService.confirmImport).not.toHaveBeenCalled();
});

test("nút xác nhận import giữ tên truy cập khi đang gửi và sau khi mở lại modal", async () => {
  let finishImport;
  userService.previewImport.mockResolvedValue({ importId: "import-valid", expiresAt: "2099-01-01T00:00:00Z", totalRows: 1, validRows: 1, invalidRows: 0, rows: [] });
  userService.confirmImport.mockImplementation(() => new Promise((resolve) => { finishImport = resolve; }));
  const view = render(<AdminUsers />);
  fireEvent.click(await screen.findByRole("button", { name: /Import Excel/u }));
  const input = view.baseElement.querySelector('input[type="file"]');
  fireEvent.change(input, { target: { files: [new File(["fixture"], "valid.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })] } });
  fireEvent.click(await screen.findByRole("button", { name: "Xem trước và kiểm tra", exact: true }));
  const confirm = await screen.findByRole("button", { name: "Xác nhận tạo tài khoản", exact: true });
  await waitFor(() => expect(confirm).not.toBeDisabled());
  fireEvent.click(confirm);
  await waitFor(() => expect(userService.confirmImport).toHaveBeenCalledTimes(1));
  try {
    expect(screen.getByRole("button", { name: "Xác nhận tạo tài khoản", exact: true })).toHaveAttribute("aria-busy", "true");
  } finally { finishImport({ createdCount: 1, unitsCreated: 1, accounts: [] }); }
  await waitFor(() => expect(confirm).toHaveAttribute("aria-busy", "false"));
  const dialog = confirm.closest('[role="dialog"]');
  fireEvent.click(within(dialog.querySelector(".ant-modal-footer")).getByRole("button", { name: "Đóng", exact: true }));
  fireEvent.click(screen.getByRole("button", { name: /Import Excel/u }));
  expect(await screen.findByRole("button", { name: "Xác nhận tạo tài khoản", exact: true })).toBeDisabled();
});

test("tạo bản xem trước theo số lượng giữ email trống và không tạo tài khoản", async () => {
  const view = render(<AdminUsers />);
  fireEvent.click(await screen.findByRole("button", { name: /Import Excel/u }));
  fireEvent.change(screen.getByLabelText("Số lượng tài khoản"), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText("Số bắt đầu"), { target: { value: "7" } });
  fireEvent.change(screen.getByLabelText("Tiền tố tên đăng nhập"), { target: { value: "dv" } });
  fireEvent.click(screen.getByRole("button", { name: "Tạo bản xem trước" }));
  expect(await screen.findByText("3 tài khoản dự kiến")).toBeInTheDocument();
  expect(screen.getByRole("cell", { name: "dv07", exact: true })).toBeInTheDocument();
  expect(screen.getByRole("cell", { name: "dv09", exact: true })).toBeInTheDocument();
  expect(screen.getAllByText("Bổ sung trong Excel")).toHaveLength(3);
  expect(screen.getByRole("button", { name: /Tải bản xem trước Excel/u })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Xác nhận tạo tài khoản" })).toBeDisabled();
  expect(userService.previewImport).not.toHaveBeenCalled();
  expect(userService.confirmImport).not.toHaveBeenCalled();
  expect(userService.createUser).not.toHaveBeenCalled();

  userService.previewImport.mockResolvedValue({ importId: "edited", expiresAt: "2099-01-01T00:00:00Z", totalRows: 3, validRows: 3, invalidRows: 0, rows: [] });
  const editedFile = new File(["edited workbook"], "da-bo-sung-email.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  fireEvent.change(view.baseElement.querySelector('input[type="file"]'), { target: { files: [editedFile] } });
  fireEvent.click(await screen.findByRole("button", { name: "Xem trước và kiểm tra" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Xác nhận tạo tài khoản" })).toBeEnabled());
  expect(userService.previewImport).toHaveBeenCalledWith(editedFile, expect.any(String));
  expect(userService.confirmImport).not.toHaveBeenCalled();
});

test("đặt lại mật khẩu chỉ hiển thị trạng thái gửi, che email mặc định và không lộ mật khẩu hoặc hash từ phản hồi", async () => {
  userService.resetPassword.mockResolvedValue({ username: "tai-khoan", email: "nguoinhan@example.com", credentialEmailStatus: "QUEUED", temporaryPassword: "legacy-secret", passwordHash: "$2b$legacy-hash" });
  render(<AdminUsers />);
  fireEvent.click(await screen.findByRole("button", { name: /Đặt lại mật khẩu$/u }));
  fireEvent.click(await screen.findByRole("button", { name: "Đặt lại", exact: true }));
  expect(await screen.findByText(/đã được xếp gửi tự động/u)).toBeInTheDocument();
  expect(screen.queryByText("nguoinhan@example.com")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Hiện email nhận thông tin đăng nhập" }));
  expect(screen.getByText("nguoinhan@example.com")).toBeInTheDocument();
  expect(screen.getAllByText("Đã đặt lại mật khẩu", { exact: true }).length).toBeGreaterThan(0);
  expect(screen.queryByDisplayValue("legacy-secret")).toBeNull();
  expect(screen.queryByText(/legacy-secret|legacy-hash/u)).toBeNull();
  expect(screen.queryByRole("button", { name: /Sao chép mật khẩu/u })).toBeNull();
  expect(document.querySelector('input[type="password"]')).toBeNull();
});

test("gửi lại email chỉ dành cho tài khoản chưa đổi mật khẩu và không phải xác nhận lần gửi đầu", async () => {
  userService.getUsers.mockResolvedValue({ items: [
    { id: "pending", username: "chua-doi", fullName: "Chưa đổi mật khẩu", role: "UNIT", isActive: true, email: "pending@example.com", mustChangePassword: true },
    { id: "changed", username: "da-doi", fullName: "Đã đổi mật khẩu", role: "ADMIN", isActive: true, email: "changed@example.com", mustChangePassword: false },
  ], total: 2 });
  userService.resendCredentialEmail.mockResolvedValue({ status: "QUEUED", channels: [] });
  render(<AdminUsers />);
  const pending = (await screen.findByRole("cell", { name: "chua-doi", exact: true })).closest("tr");
  const changed = screen.getByRole("cell", { name: "da-doi", exact: true }).closest("tr");
  expect(within(changed).getByRole("button", { name: "Gửi lại email đăng nhập" })).toBeDisabled();
  fireEvent.click(within(pending).getByRole("button", { name: "Gửi lại email đăng nhập" }));
  await waitFor(() => expect(userService.resendCredentialEmail).toHaveBeenCalledWith("pending", "pending@example.com"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Xác nhận email", exact: true })).toBeNull();
});

test("ADM-03 & VAL-C07: khóa nút Lưu khi số điện thoại sai 10 chữ số và chặn tệp không phải .xlsx", async () => {
  const view = render(<AdminUsers />);
  fireEvent.click(await screen.findByRole("button", { name: /Sửa/u }));
  const dialog = within(await screen.findByRole("dialog", { name: "Sửa tài khoản" }));
  const phoneInput = dialog.getByRole("textbox", { name: "Số điện thoại" });
  expect(phoneInput).toHaveAttribute("minlength", "10");
  expect(phoneInput).toHaveAttribute("maxlength", "10");
  fireEvent.change(phoneInput, { target: { value: "012345672" } });
  expect(await dialog.findByText(/đúng 10 chữ số/u)).toBeInTheDocument();
  await waitFor(() => expect(dialog.getByRole("button", { name: "Lưu", exact: true })).toBeDisabled());
  fireEvent.change(phoneInput, { target: { value: "0000000000" } });
  await waitFor(() => expect(dialog.getByRole("button", { name: "Lưu", exact: true })).toBeDisabled());
  fireEvent.change(phoneInput, { target: { value: "0901234567" } });
  await waitFor(() => expect(dialog.getByRole("button", { name: "Lưu", exact: true })).not.toBeDisabled());
  fireEvent.click(dialog.getByRole("button", { name: "Hủy", exact: true }));

  fireEvent.click(screen.getByRole("button", { name: /Import Excel/u }));
  const fileInput = view.baseElement.querySelector('input[type="file"]');
  expect(fileInput).toHaveAttribute("accept", ".xlsx");
  fireEvent.change(fileInput, { target: { files: [new File(["bad"], "doc.pdf", { type: "application/pdf" })] } });
  await waitFor(() => expect(screen.queryByRole("button", { name: "Xem trước và kiểm tra" })).toBeNull());
});
