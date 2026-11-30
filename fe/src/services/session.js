// Token chỉ ở bộ nhớ; refresh của trình duyệt nằm trong cookie HttpOnly.
// Marker không cấp quyền, chỉ giúp tab khôi phục cookie khi tải lại trang.
const MARKER_KEY = "browserSessionId";
let accessToken = null;
let refreshToken = null;
let currentUser = null;

// Dọn credential do phiên bản trước lưu lại, không tiếp tục dùng token từ Web Storage.
for (const key of ["accessToken", "refreshToken", "currentUser"]) sessionStorage.removeItem(key);

export const getAccessToken = () => accessToken;
export const getRefreshToken = () => refreshToken;
export const getCurrentUser = () => currentUser;
export const getSessionKey = () => sessionStorage.getItem(MARKER_KEY);

export const setSession = ({ accessToken: nextAccess, refreshToken: nextRefresh, refreshCookie, user, expiresIn }) => {
  if (nextAccess) accessToken = nextAccess;
  if (refreshCookie) refreshToken = null;
  else if (nextRefresh) refreshToken = nextRefresh;
  if (user) currentUser = user;
  if (nextAccess && (nextRefresh || refreshCookie)) sessionStorage.setItem(MARKER_KEY, crypto.randomUUID());
  if (Number.isFinite(expiresIn)) sessionStorage.setItem("sessionExpiresAt", String(Date.now() + expiresIn * 1000));
  window.dispatchEvent(new CustomEvent("auth:session", { detail: user }));
};

export const clearSession = () => {
  accessToken = null;
  refreshToken = null;
  currentUser = null;
  for (const key of [MARKER_KEY, "accessToken", "refreshToken", "currentUser", "sessionExpiresAt", "selectedPeriodId"]) sessionStorage.removeItem(key);
  window.dispatchEvent(new CustomEvent("workspace:clear"));
};
