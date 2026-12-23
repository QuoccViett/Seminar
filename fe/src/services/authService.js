// src/services/authService.js
import apiClient from "./apiClient";

const withSessionLock = (action) => navigator.locks ? navigator.locks.request("seminar-refresh", action) : action();

export const authService = {
  // public
  login: (username, password, { force = false } = {}) =>
    withSessionLock(() => apiClient.post("/auth/login/start", { username, password, force })),

  verifyLoginMfa: (challengeToken, otp, { force = false } = {}) =>
    withSessionLock(() => apiClient.post("/auth/login/verify", { challengeToken, otp, force })),

  cancelLoginMfa: (challengeToken) => apiClient.post("/auth/login/cancel", { challengeToken }),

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
