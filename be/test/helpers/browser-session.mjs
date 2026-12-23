import { URL } from "node:url";

// Bộ nghiệm thu giữ access token trong Node từ phản hồi đăng nhập thật, không đọc Web Storage.
const sessions = new WeakMap();
export function watchBrowserSession(page) {
  if (sessions.has(page)) return;
  const session = { token: null, pending: Promise.resolve() };
  sessions.set(page, session);
  page.on("response", response => {
    if (!/\/api\/v1\/auth\/(?:login(?:\/(?:start|verify))?|refresh|change-password)$/.test(new URL(response.url()).pathname) || response.status() !== 200) return;
    session.pending = response.json().then(body => {
      const result = body.data ?? body;
      if (result.accessToken) session.token = result.accessToken;
    }).catch(() => {});
  });
}
export async function browserAccessToken(page) {
  const session = sessions.get(page);
  if (!session) throw new Error("Chưa theo dõi phiên trình duyệt thử nghiệm");
  await session.pending;
  if (!session.token) throw new Error("Chưa nhận được access token từ đăng nhập thật");
  return session.token;
}
