import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { authService } from "../../../services/authService";
import { clearSession, getAccessToken } from "../../../services/session";
import LoginPage from "../../../pages/auth/LoginPage";

afterEach(() => { cleanup(); clearSession(); vi.restoreAllMocks(); });

function renderLogin() {
  render(<MemoryRouter initialEntries={["/login"]}><AuthProvider><Routes>
    <Route path="/login" element={<LoginPage />} />
    <Route path="/unit/dashboard" element={<span>Đã đăng nhập</span>} />
  </Routes></AuthProvider></MemoryRouter>);
}

function submitPassword() {
  fireEvent.change(screen.getByPlaceholderText("Tên đăng nhập"), { target: { value: "testuser" } });
  fireEvent.change(screen.getByPlaceholderText("Mật khẩu"), { target: { value: "password-only-first-step" } });
  fireEvent.click(screen.getByRole("button", { name: "Đăng nhập", exact: true }));
}

async function enterPassword() {
  submitPassword();
  return screen.findByPlaceholderText("Mã 6 chữ số hoặc mã khôi phục");
}

test("đăng nhập không hiện cấu hình, giữ tự điền và cho thử lại sau lỗi kết nối", async () => {
  const login = vi.spyOn(authService, "login")
    .mockRejectedValueOnce({ message: "Kết nối quá thời gian. Vui lòng thử lại." })
    .mockResolvedValueOnce({ accessToken: "access", refreshCookie: true, user: { id: "1", role: "UNIT" } });
  renderLogin();
  expect(screen.queryByText("Cấu hình sử dụng")).not.toBeInTheDocument();
  expect(screen.getByPlaceholderText("Tên đăng nhập")).toHaveAttribute("autocomplete", "username");
  expect(screen.getByPlaceholderText("Mật khẩu")).toHaveAttribute("autocomplete", "current-password");
  submitPassword();
  expect(await screen.findByRole("alert")).toHaveTextContent("Kết nối quá thời gian");
  expect(getAccessToken()).toBeNull();
  expect(login).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Đăng nhập", exact: true }));
  expect(await screen.findByText("Đã đăng nhập")).toBeInTheDocument();
  expect(login).toHaveBeenCalledTimes(2);
});

test("mật khẩu đúng chuyển sang màn OTP riêng; mã sai giữ màn để thử lại và chỉ tạo phiên khi mã đúng", async () => {
  const login = vi.spyOn(authService, "login").mockResolvedValue({ mfaRequired: true, challengeToken: "challenge-memory", expiresIn: 300 });
  const verify = vi.spyOn(authService, "verifyLoginMfa")
    .mockRejectedValueOnce({ status: 401, code: "MFA_INVALID", message: "Mã xác thực không hợp lệ. Hãy thử lại." })
    .mockResolvedValueOnce({ accessToken: "verified-access", refreshToken: "verified-refresh", user: { id: "1", role: "UNIT" } });
  renderLogin();
  expect(screen.queryByPlaceholderText("Mã 6 chữ số hoặc mã khôi phục")).not.toBeInTheDocument();
  const code = await enterPassword();
  expect(screen.queryByText("Cấu hình sử dụng")).not.toBeInTheDocument();
  expect(screen.queryByPlaceholderText("Mật khẩu")).not.toBeInTheDocument();
  expect(screen.queryByPlaceholderText("Tên đăng nhập")).not.toBeInTheDocument();
  expect(getAccessToken()).toBeNull();
  expect(login).toHaveBeenCalledOnce();
  fireEvent.change(code, { target: { value: "111111" } });
  fireEvent.click(screen.getByRole("button", { name: "Xác thực", exact: true }));
  await screen.findAllByText("Mã xác thực không hợp lệ. Hãy thử lại.");
  expect(code).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Hủy", exact: true })).toBeEnabled();
  expect(getAccessToken()).toBeNull();
  expect(login).toHaveBeenCalledOnce();
  fireEvent.change(code, { target: { value: "654321" } });
  fireEvent.click(screen.getByRole("button", { name: "Xác thực", exact: true }));
  expect(await screen.findByText("Đã đăng nhập")).toBeInTheDocument();
  expect(verify).toHaveBeenLastCalledWith("challenge-memory", "654321", { force: false });
  expect(getAccessToken()).toBe("verified-access");
});

test("challenge hết hạn giữ lời nhắc; chỉ quay về nhập mật khẩu khi người dùng chọn hủy", async () => {
  vi.spyOn(authService, "login").mockResolvedValue({ mfaRequired: true, challengeToken: "challenge-expired", expiresIn: 300 });
  vi.spyOn(authService, "verifyLoginMfa").mockRejectedValue({ status: 401, code: "MFA_CHALLENGE_EXPIRED", message: "Phiên xác thực đã hết hạn. Hãy hủy và đăng nhập lại." });
  const cancel = vi.spyOn(authService, "cancelLoginMfa").mockResolvedValue({ success: true });
  renderLogin();
  const code = await enterPassword();
  fireEvent.change(code, { target: { value: "111111" } });
  fireEvent.click(screen.getByRole("button", { name: "Xác thực", exact: true }));
  await screen.findByText("Phiên xác thực đã hết hạn. Hãy hủy và đăng nhập lại.");
  expect(screen.queryByPlaceholderText("Mật khẩu")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Hủy", exact: true }));
  await waitFor(() => expect(cancel).toHaveBeenCalledWith("challenge-expired"));
  expect(screen.getByPlaceholderText("Mật khẩu")).toHaveValue("");
  expect(getAccessToken()).toBeNull();
});

test("đăng nhập mô phỏng VNeID hiển thị danh sách công dân mẫu che CCCD và đăng nhập thành công", async () => {
  vi.spyOn(authService, "getVneidConfig").mockResolvedValue({
    enabled: true,
    mode: "mock",
    demoAccounts: [
      { subject: "vneid-demo-02", citizenId: "079201000002", fullName: "Trần Thị Lan Anh", dateOfBirth: "1995-08-22", level: 2, linked: true, linkedActive: true, linkedRole: "UNIT", linkedUnitName: "Cơ sở Đoàn demo 01" },
    ],
  });
  const vneidLogin = vi.spyOn(authService, "vneidMockLogin").mockResolvedValue({
    accessToken: "vneid-access",
    refreshCookie: true,
    user: { id: "u2", role: "UNIT", username: "coso01" },
  });
  renderLogin();
  const trigger = await screen.findByRole("button", { name: /Đăng nhập bằng VNeID/u });
  fireEvent.click(trigger);
  expect(await screen.findByText("Trần Thị Lan Anh")).toBeInTheDocument();
  expect(screen.queryByText("079201000002")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Xác nhận đăng nhập VNeID" }));
  expect(await screen.findByText("Đã đăng nhập")).toBeInTheDocument();
  expect(vneidLogin).toHaveBeenCalledWith("vneid-demo-02", { force: false });
});

test("đăng nhập VNeID từ lần thứ 2 trở đi mở bước xác thực 2FA không cần nhập mật khẩu", async () => {
  vi.spyOn(authService, "getVneidConfig").mockResolvedValue({
    enabled: true,
    mode: "mock",
    demoAccounts: [
      { subject: "vneid-demo-02", citizenId: "079201000002", fullName: "Trần Thị Lan Anh", dateOfBirth: "1995-08-22", level: 2, linked: true, linkedActive: true, linkedReady: true, linkedRole: "UNIT", linkedUnitName: "Cơ sở Đoàn demo 01" },
    ],
  });
  vi.spyOn(authService, "vneidMockLogin").mockResolvedValue({ mfaRequired: true, challengeToken: "vneid-mfa-challenge", expiresIn: 300 });
  const verify = vi.spyOn(authService, "verifyLoginMfa").mockResolvedValue({
    accessToken: "vneid-mfa-access",
    refreshCookie: true,
    user: { id: "u2", role: "UNIT", username: "coso01", vneidSubject: "vneid-demo-02" },
  });
  renderLogin();
  fireEvent.click(await screen.findByRole("button", { name: /Đăng nhập bằng VNeID/u }));
  expect(await screen.findByText("Trần Thị Lan Anh")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Xác nhận đăng nhập VNeID" }));
  const otpInput = await screen.findByPlaceholderText("Mã 6 chữ số hoặc mã khôi phục");
  expect(screen.queryByPlaceholderText("Mật khẩu")).not.toBeInTheDocument();
  fireEvent.change(otpInput, { target: { value: "654321" } });
  fireEvent.click(screen.getByRole("button", { name: "Xác thực", exact: true }));
  expect(await screen.findByText("Đã đăng nhập")).toBeInTheDocument();
  expect(verify).toHaveBeenCalledWith("vneid-mfa-challenge", "654321", { force: false });
});
