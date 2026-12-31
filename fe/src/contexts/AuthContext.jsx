import { createContext, useCallback, useContext, useEffect, useState } from "react";
import SessionNotice from "../components/common/SessionNotice";
import { useNavigate } from "react-router-dom";
import { authService } from "../services/authService";
import { refreshSession } from "../services/apiClient";
import {
  getAccessToken,
  getRefreshToken,
  getCurrentUser,
  getSessionKey,
  setSession,
  clearSession,
} from "../services/session";

const AuthContext = createContext(null);

/** Xác thực hồ sơ bằng backend trước khi mở nghiệp vụ, khôi phục lỗi mạng có đường thử lại
 * Mọi refresh/đổi mật khẩu cập nhật danh tính cùng token, cache không được cấp quyền khi server chưa xác nhận
 */
export function AuthProvider({ children }) {
  const navigate = useNavigate();

  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [restoreError, setRestoreError] = useState("");
  const [sessionMessage, setSessionMessage] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    // Mỗi lần effect chạy đều khôi phục phiên riêng để StrictMode có thể hủy lần đầu và chạy lại
    // Cờ hủy ngăn phản hồi cũ cập nhật trạng thái sau khi effect đã dọn dẹp
    let cancelled = false;

    async function restore() {
      const accessToken = getAccessToken();
      if (!accessToken && !getSessionKey()) {
        setLoading(false);
        return;
      }

      setLoading(true); setRestoreError("");

      try {
        if (!accessToken) await refreshSession();
        if (cancelled) return;
        const fresh = await authService.getMe();
        if (cancelled) return;
        setUser(fresh);
        setSession({ user: fresh });
      } catch (err) {
        if (cancelled) return;
        // Hồ sơ cache không xác nhận được quyền, lỗi mạng cho thử lại thay vì mở trang bằng role cũ
        setUser(null);
        const status = err.status ?? err.response?.status;
        if (status === 401) {
          if (err.response?.data?.code === "SESSION_IDLE_TIMEOUT") setSessionMessage("Phiên đã hết hạn do không thao tác. Vui lòng đăng nhập lại.");
          clearSession();
        }
        else setRestoreError("Không thể kiểm tra phiên đăng nhập, vui lòng thử lại");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    restore();
    return () => { cancelled = true; };
  }, [retry]);

  useEffect(() => {
    const onUnauthorized = (event) => {
      const text = event.detail?.reason === "idle" ? "Phiên đã hết hạn do không thao tác trong 3 phút. Vui lòng đăng nhập lại." : event.detail?.reason === "replaced" ? "Tài khoản vừa đăng nhập ở nơi khác" : "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
      // Guard cũng điều hướng khi user thành null và có thể ghi đè location.state của lệnh navigate
      // Giữ câu thông báo trong provider tới lần đăng nhập/đăng xuất có chủ đích để nhiều 401 không làm mất lý do
      setSessionMessage(text);
      clearSession();
      setUser(null);
      navigate("/login", {
        replace: true,
        state: { message: text },
      });
    };
    window.addEventListener("auth:unauthorized", onUnauthorized);
    /** Nhận hồ sơ refresh và yêu cầu đổi mật khẩu từ BE, không tin role từ form hoặc cache */
    const onSession = (event) => { if (event.detail) setUser(event.detail); };
    const onPassword = () => { setUser((current) => current ? { ...current, mustChangePassword: true } : null); navigate("/change-password", { replace: true }); };
    window.addEventListener("auth:session", onSession);
    window.addEventListener("auth:password-required", onPassword);
    const onMfa = () => { setUser(current => current ? { ...current, mfaEnrollmentRequired: true } : null); navigate("/security", { replace: true }); };
    const onVneid = () => { setUser(current => current ? { ...current, vneidLinkRequired: true } : null); navigate("/vneid-link", { replace: true }); };
    window.addEventListener("auth:mfa-required", onMfa);
    window.addEventListener("auth:vneid-required", onVneid);
    return () => { window.removeEventListener("auth:unauthorized", onUnauthorized); window.removeEventListener("auth:session", onSession); window.removeEventListener("auth:password-required", onPassword); window.removeEventListener("auth:mfa-required", onMfa); window.removeEventListener("auth:vneid-required", onVneid); };
  }, [navigate]);

  const acceptLogin = useCallback((result) => {
    // contract login: { accessToken, refreshToken, tokenType, expiresIn, user }
    const { accessToken, refreshToken, refreshCookie, user: nextUser } = result ?? {};

    if (!accessToken || (!refreshToken && !refreshCookie) || !nextUser) {
      throw {
        message: "Phản hồi đăng nhập không hợp lệ (thiếu token hoặc user).",
      };
    }

    setSession(result);
    setSessionMessage("");
    setUser(nextUser);
    return nextUser;
  }, []);

  const login = useCallback(async (username, password, options) => {
    const result = await authService.login(username, password, options);
    if (result?.mfaRequired === true && typeof result.challengeToken === "string") return result;
    return acceptLogin(result);
  }, [acceptLogin]);

  const verifyLoginMfa = useCallback(async (challengeToken, otp, options) => {
    return acceptLogin(await authService.verifyLoginMfa(challengeToken, otp, options));
  }, [acceptLogin]);

  const loginWithVneid = useCallback(async (subject, options) => {
    const result = await authService.vneidMockLogin(subject, options);
    if (result?.mfaRequired === true && typeof result.challengeToken === "string") return result;
    return acceptLogin(result);
  }, [acceptLogin]);

  // ---------- Logout ----------
  /** Thu hồi phiên trên máy chủ khi có token và luôn xóa phiên cục bộ sau đó
   * Lỗi mạng không ghi đối tượng lỗi vì đối tượng đó có thể chứa thông tin xác thực
   */
  const logout = useCallback(async (notice) => {
    const noticeText = typeof notice === "string" ? notice : "";
    const key = getSessionKey();
    const refreshToken = getRefreshToken();
    try {
      await authService.logout(refreshToken);
    } catch {
      console.warn("Không thể thu hồi phiên trên máy chủ, phiên cục bộ đã được xóa");
    } finally {
      if (getSessionKey() === key) {
        window.dispatchEvent(new Event("auth:logout"));
        clearSession();
        setSessionMessage(noticeText);
        setUser(null);
        navigate("/login", { replace: true, ...(noticeText ? { state: { message: noticeText } } : {}) });
      }
    }
  }, [navigate]);

  const refreshUser = useCallback(async () => {
    const fresh = await authService.getMe();
    setUser(fresh);
    setSession({ user: fresh });
    return fresh;
  }, []);

  const updateUser = useCallback((patch) => {
    setUser((current) => {
      const next = current ? { ...current, ...patch } : patch;
      if (next) setSession({ user: next });
      return next;
    });
  }, []);

  /** Lưu nguyên cặp token thay thế do backend cấp sau khi đổi mật khẩu thành công
   * Phiên cũ đã bị thu hồi nên không được giữ access hoặc refresh token trước đó
   */
  const changePassword = useCallback(async (currentPassword, newPassword) => {
    const result = await authService.changePassword(currentPassword, newPassword);
    if (!result?.accessToken || (!result?.refreshToken && !result?.refreshCookie) || !result?.user) {
      throw { message: "Phản hồi đổi mật khẩu không hợp lệ." };
    }
    setSession(result);
    setUser(result.user);
    window.dispatchEvent(new CustomEvent("workspace:clear"));
    return result.user;
  }, []);
  const value = {
    user,
    loading,
    restoreError,
    sessionMessage,
    retryRestore: () => setRetry((value) => value + 1),
    isAuthenticated: !!user,
    login,
    loginWithVneid,
    verifyLoginMfa,
    logout,
    refreshUser,
    updateUser,
    changePassword,
    role: user?.role ?? null,
    mustChangePassword: !!user?.mustChangePassword,
  };

  return <AuthContext.Provider value={value}>{children}{user && <SessionNotice key={getSessionKey()} logout={logout} />}</AuthContext.Provider>;
}

/** Trả ngữ cảnh đăng nhập cho component và báo lỗi rõ ràng khi thiếu provider */
export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("Cần dùng useAuth bên trong AuthProvider");
  return ctx;
};
