import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { authService } from "../../../services/authService";
import { clearSession, getAccessToken, setSession } from "../../../services/session";
import SecurityPage from "../../../pages/auth/SecurityPage";

afterEach(() => { cleanup(); clearSession(); vi.restoreAllMocks(); });

test("mã bật MFA sai giữ QR và phiên đăng nhập để thử lại hoặc hủy", async () => {
  setSession({ accessToken: "authenticated-access", refreshToken: "authenticated-refresh" });
  vi.spyOn(authService, "getMe").mockResolvedValue({ id: "1", role: "UNIT", mfaEnabled: false, mfaAvailable: true });
  vi.spyOn(authService, "mfaSetup").mockResolvedValue({ secret: "TESTSECRET", otpauthUrl: "otpauth://totp/Seminar:test?secret=TESTSECRET&issuer=Seminar" });
  const enable = vi.spyOn(authService, "mfaEnable")
    .mockRejectedValueOnce({ status: 401, code: "MFA_INVALID", message: "Mã xác thực không hợp lệ. Hãy dùng mã mới." })
    .mockResolvedValueOnce({ recoveryCodes: ["recovery-one"] });
  const logout = vi.spyOn(authService, "logout").mockResolvedValue({ success: true });
  render(<MemoryRouter initialEntries={["/security"]}><AuthProvider><Routes>
    <Route path="/security" element={<SecurityPage />} />
    <Route path="/login" element={<span>Trang đăng nhập</span>} />
  </Routes></AuthProvider></MemoryRouter>);
  fireEvent.change(await screen.findByLabelText("Xác nhận mật khẩu hiện tại"), { target: { value: "current-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Thiết lập xác thực hai bước", exact: true }));
  const qr = await screen.findByRole("img", { name: "Mã QR thiết lập xác thực hai bước" });
  const code = screen.getByLabelText("Mã sáu chữ số trong ứng dụng");
  fireEvent.change(code, { target: { value: "111111" } });
  fireEvent.click(screen.getByRole("button", { name: "Xác nhận bật", exact: true }));
  await screen.findByText("Mã xác thực không hợp lệ. Hãy dùng mã mới.");
  expect(qr).toBeInTheDocument();
  expect(code).toHaveValue("111111");
  expect(getAccessToken()).toBe("authenticated-access");
  expect(logout).not.toHaveBeenCalled();
  fireEvent.change(code, { target: { value: "654321" } });
  fireEvent.click(screen.getByRole("button", { name: "Xác nhận bật", exact: true }));
  await screen.findByLabelText("Mã khôi phục");
  await waitFor(() => expect(enable).toHaveBeenCalledTimes(2));
  expect(logout).not.toHaveBeenCalled();
});

test("hủy thiết lập MFA xóa QR khỏi giao diện mà vẫn giữ phiên", async () => {
  setSession({ accessToken: "authenticated-access", refreshToken: "authenticated-refresh" });
  vi.spyOn(authService, "getMe").mockResolvedValue({ id: "1", role: "UNIT", mfaEnabled: false, mfaAvailable: true });
  vi.spyOn(authService, "mfaSetup").mockResolvedValue({ secret: "TESTSECRET", otpauthUrl: "otpauth://totp/Seminar:test?secret=TESTSECRET" });
  render(<MemoryRouter initialEntries={["/security"]}><AuthProvider><Routes><Route path="/security" element={<SecurityPage />} /></Routes></AuthProvider></MemoryRouter>);
  fireEvent.change(await screen.findByLabelText("Xác nhận mật khẩu hiện tại"), { target: { value: "current-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Thiết lập xác thực hai bước", exact: true }));
  await screen.findByRole("img", { name: "Mã QR thiết lập xác thực hai bước" });
  fireEvent.click(screen.getByRole("button", { name: "Hủy", exact: true }));
  expect(screen.queryByRole("img", { name: "Mã QR thiết lập xác thực hai bước" })).not.toBeInTheDocument();
  expect(await screen.findByLabelText("Xác nhận mật khẩu hiện tại")).toBeInTheDocument();
  expect(getAccessToken()).toBe("authenticated-access");
});
