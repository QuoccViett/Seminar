import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import { AuthProvider, useAuth } from "../../contexts/AuthContext";
import { authService } from "../../services/authService";
import { RequireAuth } from "../../routes/guards";
import LoginPage from "../../pages/auth/LoginPage";
import { setSession, clearSession, getAccessToken, getRefreshToken } from "../../services/session";

/** Hiển thị trạng thái khôi phục qua giao diện công khai của provider
 * Nhờ vậy phép thử phát hiện trạng thái tải kéo dài mà người dùng nhìn thấy
 */
function SessionStatus() {
  const { loading, user } = useAuth();
  return <span>{loading ? "Đang tải" : user?.fullName ?? "Chưa đăng nhập"}</span>;
}

/** Gỡ provider và listener phiên của từng phép thử trước khi xóa bộ nhớ và spy
 * Vitest không bật globals nên cleanup tường minh tránh sự kiện refresh chạy sang cây React cũ
 */
afterEach(() => {
  cleanup();
  clearSession();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

/** StrictMode hủy effect đầu rồi chạy lại khi đã có phiên lưu trên trình duyệt
 * Hồ sơ từ backend phải kết thúc trạng thái tải dù phản hồi đầu đã bị hủy
 */
test("khôi phục phiên trong StrictMode không kẹt tải", async () => {
  setSession({ accessToken: "access-thu", refreshToken: "refresh-thu" });
  vi.spyOn(authService, "getMe").mockResolvedValue({ id: "1", fullName: "Người dùng thử" });

  render(<StrictMode><MemoryRouter><AuthProvider><SessionStatus /></AuthProvider></MemoryRouter></StrictMode>);

  expect(await screen.findByText("Người dùng thử")).toBeInTheDocument();
  expect(screen.queryByText("Đang tải")).not.toBeInTheDocument();
});

/** Khi lệnh xem hồ sơ làm mới phiên, effect phải giữ token vừa xoay vòng thay vì ghi đè token cũ
 * Mô phỏng thay đổi bộ nhớ phiên ngay trước khi phản hồi hồ sơ hoàn tất
 */
test("khôi phục hồ sơ giữ access token vừa làm mới", async () => {
  setSession({ accessToken: "access-cu", refreshToken: "refresh-cu" });
  vi.spyOn(authService, "getMe").mockImplementation(async () => {
    setSession({ accessToken: "access-moi", refreshToken: "refresh-moi" });
    return { id: "1", fullName: "Phiên mới" };
  });
  render(<MemoryRouter><AuthProvider><SessionStatus /></AuthProvider></MemoryRouter>);
  expect(await screen.findByText("Phiên mới")).toBeInTheDocument();
  expect(getAccessToken()).toBe("access-moi");
  expect(getRefreshToken()).toBe("refresh-moi");
});

/** Role cache không mở trang khi máy chủ không xác nhận phiên, người dùng có thể thử lại sau lỗi mạng */
test("không dùng danh tính cache khi kiểm phiên thất bại", async () => {
  setSession({ accessToken: "access-thu" });
  sessionStorage.setItem("currentUser", JSON.stringify({ id: "cu", fullName: "Quyền cache cũ", role: "ADMIN" }));
  vi.spyOn(authService, "getMe").mockRejectedValue({ message: "Không thể kết nối máy chủ" });
  render(<MemoryRouter><AuthProvider><SessionStatus /></AuthProvider></MemoryRouter>);
  expect(await screen.findByText("Chưa đăng nhập")).toBeInTheDocument();
  expect(screen.queryByText("Quyền cache cũ")).not.toBeInTheDocument();
});

/** Phiên bị server từ chối phải xóa quyền và giữ lời nhắc ngay cả khi guard cũng chuyển về login
 * Dùng provider, guard và trang login thật để bắt cạnh tranh điều hướng, không chỉ kiểm state nội bộ
 * Hai sự kiện 401 cùng lúc mô phỏng các request nghiệp vụ đồng thời nhưng không giả backend cho nghiệm thu Chrome
 */
test("thông báo hết phiên không mất khi guard đồng thời điều hướng", async () => {
  setSession({ accessToken: "access-thu" });
  vi.spyOn(authService, "getMe").mockResolvedValue({ id: "thu-het-phien", fullName: "Người đang thao tác", role: "UNIT" });
  render(<MemoryRouter initialEntries={["/unit/records"]}><AuthProvider><Routes>
    <Route element={<RequireAuth />}><Route path="/unit/records" element={<SessionStatus />} /></Route>
    <Route path="/login" element={<LoginPage />} />
  </Routes></AuthProvider></MemoryRouter>);
  await screen.findByText("Người đang thao tác");
  act(() => { window.dispatchEvent(new CustomEvent("auth:unauthorized")); window.dispatchEvent(new CustomEvent("auth:unauthorized")); });
  expect(await screen.findByText("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Đăng nhập", exact: true })).toBeInTheDocument();
  expect(sessionStorage.getItem("accessToken")).toBeNull();
});


test("phiên bị thay thế hiển thị đúng lý do trên trang đăng nhập", async () => {
  setSession({ accessToken: "access-thu" });
  vi.spyOn(authService, "getMe").mockResolvedValue({ id: "1", fullName: "Người dùng", role: "UNIT" });
  render(<MemoryRouter initialEntries={["/unit/records"]}><AuthProvider><Routes>
    <Route element={<RequireAuth />}><Route path="/unit/records" element={<SessionStatus />} /></Route>
    <Route path="/login" element={<LoginPage />} />
  </Routes></AuthProvider></MemoryRouter>);
  await screen.findByText("Người dùng");
  act(() => window.dispatchEvent(new CustomEvent("auth:unauthorized", { detail: { reason: "replaced" } })));
  expect(await screen.findByText("Tài khoản vừa đăng nhập ở nơi khác")).toBeInTheDocument();
});

test("heartbeat không tự gia hạn khi không tương tác và dừng sau đăng xuất", async () => {
  setSession({ accessToken: "access-thu", refreshToken: "refresh-thu" });
  vi.spyOn(authService, "getMe").mockResolvedValue({ id: "1", fullName: "Người dùng" });
  const heartbeat = vi.spyOn(authService, "heartbeat").mockResolvedValue(null);
  vi.spyOn(authService, "logout").mockResolvedValue({ success: true });
  function Logout() { const { logout } = useAuth(); return <button onClick={logout}>Thoát</button>; }
  vi.useFakeTimers();
  try {
    await act(async () => { render(<MemoryRouter><AuthProvider><SessionStatus /><Logout /></AuthProvider></MemoryRouter>); });
    expect(screen.getByText("Người dùng")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(120000); });
    expect(heartbeat).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByText("Thoát")); });
    await act(async () => { await vi.advanceTimersByTimeAsync(120000); });
    expect(heartbeat).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});


test("đăng nhập tự thay phiên qua backend trong một yêu cầu và không mở xác nhận", async () => {
  const login = vi.spyOn(authService, "login")
    .mockResolvedValueOnce({ accessToken: "moi", refreshToken: "refresh-moi", user: { id: "1", role: "ADMIN" } });
  render(<MemoryRouter initialEntries={["/login"]}><AuthProvider><Routes>
    <Route path="/login" element={<LoginPage />} />
    <Route path="/admin/dashboard" element={<span>Đã vào</span>} />
  </Routes></AuthProvider></MemoryRouter>);
  fireEvent.change(screen.getByPlaceholderText("Tên đăng nhập"), { target: { value: "admin" } });
  fireEvent.change(screen.getByPlaceholderText("Mật khẩu"), { target: { value: "matkhau" } });
  fireEvent.click(screen.getByRole("button", { name: "Đăng nhập", exact: true }));
  expect(await screen.findByText("Đã vào")).toBeInTheDocument();
  expect(login).toHaveBeenCalledTimes(1);
  expect(login).toHaveBeenLastCalledWith("admin", "matkhau", { force: false });
  expect(getAccessToken()).toBe("moi");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(screen.queryByText("Đồng ý")).toBeNull();
});

test("149/150/179/180 giây: cảnh báo không tự gia hạn và hết phiên xóa token",async()=>{
  vi.useFakeTimers();
  try {
    const now=Date.now();
    setSession({accessToken:"test-idle",refreshCookie:true,sessionId:"idle-test",serverTime:now,idleExpiresAt:now+180000});
    vi.spyOn(authService,"getMe").mockResolvedValue({id:"idle",fullName:"Đang làm việc"});
    const activity=vi.spyOn(authService,"activity");
    await act(async()=>{render(<MemoryRouter><AuthProvider><SessionStatus/></AuthProvider></MemoryRouter>);});
    await act(async()=>vi.advanceTimersByTimeAsync(149000));
    expect(screen.queryByText("Tiếp tục làm việc")).toBeNull();
    await act(async()=>vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByText("Tiếp tục làm việc")).toBeInTheDocument();
    await act(async()=>vi.advanceTimersByTimeAsync(29000));
    expect(screen.getByText("1 giây")).toBeInTheDocument();
    await act(async()=>vi.advanceTimersByTimeAsync(1000));
    expect(getAccessToken()).toBeNull();
    expect(activity).not.toHaveBeenCalled();
  } finally {vi.useRealTimers();}
});
