// src/services/authService.js
import apiClient from "./apiClient";

const withSessionLock = (action) => navigator.locks ? navigator.locks.request("seminar-refresh", action) : action();

export const authService = {
  // public
  // Lần đăng nhập đầu có thể phải chờ Render thức dậy. Không tự gửi lại mật khẩu.
  login: (username, password, { force = false } = {}) =>
    withSessionLock(() => apiClient.post("/auth/login/start", { username, password, force }, { timeout: 90000 })),

  verifyLoginMfa: (challengeToken, otp, { force = false } = {}) =>
    withSessionLock(() => apiClient.post("/auth/login/verify", { challengeToken, otp, force })),

  cancelLoginMfa: (challengeToken) => apiClient.post("/auth/login/cancel", { challengeToken }),

  getVneidConfig: () => apiClient.get("/auth/vneid/config"),

  vneidMockLogin: (subject, { force = false } = {}) =>
    withSessionLock(() => apiClient.post("/auth/vneid/mock-login", { subject, force }, { timeout: 90000 })),

  activity: () => apiClient.post("/auth/activity"),
  heartbeat: () => apiClient.post("/auth/heartbeat"),

  refresh: (refreshToken) =>
    withSessionLock(() => apiClient.post("/auth/refresh", refreshToken ? { refreshToken } : {})),

  logout: (refreshToken) =>
    withSessionLock(() => apiClient.post("/auth/logout", refreshToken ? { refreshToken } : {})),

  // cần Bearer
  getMe: () =>
    apiClient.get("/auth/me"),

  changePassword: (currentPassword, newPassword) =>
    apiClient.post("/auth/change-password", { currentPassword, newPassword }),
  mfaStatus: () => apiClient.get("/auth/mfa"),
  mfaSetup: (password) => apiClient.post("/auth/mfa/setup", { password }),
  mfaEnable: (otp) => apiClient.post("/auth/mfa/enable", { otp }),
  mfaReplace: (password, otp) => apiClient.post("/auth/mfa/replace", { password, otp }),
  mfaDisable: (password, otp) => apiClient.post("/auth/mfa/disable", { password, otp }),
};
