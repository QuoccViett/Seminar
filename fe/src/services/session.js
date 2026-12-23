// Token chỉ ở bộ nhớ; refresh của trình duyệt nằm trong cookie HttpOnly.
// Marker không cấp quyền, chỉ giúp tab khôi phục cookie khi tải lại trang.
const MARKER_KEY = "browserSessionId";
let accessToken = null;
let refreshToken = null;
let currentUser = null;
let idleDeadline = 0;
let serverStamp = 0;
export const getIdleDeadline = () => idleDeadline;

export function updateDeadline({ sessionId, idleExpiresAt, serverTime }, receivedAt = Date.now()) {
  if (!sessionId || sessionId !== getSessionKey() || !Number.isFinite(idleExpiresAt) ||
      !Number.isFinite(serverTime) || serverTime < serverStamp) return false;
  serverStamp = serverTime;
  idleDeadline = receivedAt + idleExpiresAt - serverTime;
  window.dispatchEvent(new Event("auth:deadline"));
  return true;
}

// Dọn credential do phiên bản trước lưu lại, không tiếp tục dùng token từ Web Storage.
for (const key of ["accessToken", "refreshToken", "currentUser"]) sessionStorage.removeItem(key);

export const getAccessToken = () => accessToken;
export const getRefreshToken = () => refreshToken;
export const getCurrentUser = () => currentUser;
export const getSessionKey = () => sessionStorage.getItem(MARKER_KEY);

export const setSession = ({ accessToken: nextAccess, refreshToken: nextRefresh, refreshCookie, user, expiresIn, sessionId, idleExpiresAt, serverTime }) => {
  if (nextAccess) accessToken = nextAccess;
  if (refreshCookie) refreshToken = null;
  else if (nextRefresh) refreshToken = nextRefresh;
  if (user) currentUser = user;
  if (nextAccess && (nextRefresh || refreshCookie)) {
    const key = sessionId ?? crypto.randomUUID();
    if (key !== getSessionKey()) { idleDeadline = 0; serverStamp = 0; }
    sessionStorage.setItem(MARKER_KEY, key);
    updateDeadline({ sessionId, idleExpiresAt, serverTime });
  }
  if (Number.isFinite(expiresIn)) sessionStorage.setItem("sessionExpiresAt", String(Date.now() + expiresIn * 1000));
  window.dispatchEvent(new CustomEvent("auth:session", { detail: user }));
};

export const clearSession = () => {
  idleDeadline = 0; serverStamp = 0;
  accessToken = null;
  refreshToken = null;
  currentUser = null;
  for (const key of [MARKER_KEY, "accessToken", "refreshToken", "currentUser", "sessionExpiresAt", "selectedPeriodId", "reviewPageSize"]) sessionStorage.removeItem(key);
  window.dispatchEvent(new CustomEvent("workspace:clear"));
};
