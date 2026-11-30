import "reflect-metadata";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { createServer } from "node:https";
import { URL, fileURLToPath } from "node:url";
import process from "node:process";
import console from "node:console";
import express from "express";
import { ConfigService } from "@nestjs/config";
import { HttpException, UnauthorizedException } from "@nestjs/common";
import { chromium } from "playwright";
import { AuthController } from "../../dist/modules/auth/auth.controller.js";
import { BrowserSessionService } from "../../dist/modules/auth/browser-session.service.js";
import { installHttpSecurity } from "../../dist/common/middleware/http-security.js";

// Chỉ kiểm ranh giới trình duyệt/cookie/CSP bằng tài khoản giả trong bộ nhớ, không truy cập DB/provider thật.
const root = fileURLToPath(new URL("../../", import.meta.url));
const frontend = resolve(root, ".tmp/security-fe-dist");
if (!existsSync(resolve(frontend, "index.html"))) throw new Error("Cần build frontend cùng origin vào be/.tmp/security-fe-dist trước khi kiểm");
const directory = resolve(root, `.tmp/security-browser-${randomUUID()}`);
mkdirSync(directory, { recursive: true, mode: 0o700 });
const openssl = process.env.OPENSSL_PATH ?? (process.platform === "win32" ? "C:/Program Files/Git/usr/bin/openssl.exe" : "openssl");
execFileSync(openssl, ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", resolve(directory, "key.pem"), "-out", resolve(directory, "cert.pem"), "-subj", "/CN=localhost", "-days", "1"], { stdio: "ignore" });
const app = express(); app.use(express.json());
installHttpSecurity(app, { trustProxy: false, rateLimit: true });
const config = new ConfigService({ NODE_ENV: "production", JWT_REFRESH_TTL_SECONDS: 600 });
const user = { id: randomUUID(), username: "security-fixture", fullName: "Tài khoản thử bảo mật", role: "UNIT", unitId: randomUUID(), mustChangePassword: false };
let refreshToken = ""; let accessToken = ""; let accessValid = true;
const pair = () => {
  refreshToken = randomBytes(48).toString("base64url"); accessToken = randomBytes(32).toString("base64url"); accessValid = true;
  return { accessToken, refreshToken, user, expiresIn: 900, tokenType: "Bearer" };
};
const controller = new AuthController({
  login: async () => pair(),
  refresh: async body => { if (!refreshToken || body?.refreshToken !== refreshToken) throw new UnauthorizedException(); return pair(); },
  logout: async body => { if (body?.refreshToken !== refreshToken) throw new UnauthorizedException(); refreshToken = ""; accessValid = false; return { success: true }; },
}, new BrowserSessionService(config));
for (const action of ["login", "refresh", "logout"]) {
  app.post(`/api/v1/auth/${action}`, async (req, res) => {
    try { res.json(action === "login" ? await controller.login(req.body, req.ip, req, res) : await controller[action](req.body, req, res)); }
    catch (error) { res.status(error instanceof HttpException ? error.getStatus() : 500).json({ code: "UNAUTHORIZED", message: "Yêu cầu bị từ chối", details: [] }); }
  });
}
app.use("/api/v1", (req, res) => {
  if (!accessValid || req.headers.authorization !== `Bearer ${accessToken}`) return res.status(401).json({ code: "UNAUTHORIZED", message: "Phiên đã hết hạn", details: [] });
  if (req.path === "/auth/me") return res.json(user);
  if (req.path === "/notifications/unread-count") return res.json({ count: 0 });
  return res.json({ items: [], total: 0, page: 1, pageSize: 20 });
});
app.use(express.static(frontend, { dotfiles: "allow" })); app.use((_req, res) => res.sendFile(resolve(frontend, "index.html"), { dotfiles: "allow" }));
const server = createServer({ key: readFileSync(resolve(directory, "key.pem")), cert: readFileSync(resolve(directory, "cert.pem")) }, app).listen(0, "127.0.0.1");
await new Promise(resolve => server.once("listening", resolve));
const origin = `https://localhost:${server.address().port}`; config.set("WEB_ORIGINS", origin);
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage(); page.setDefaultTimeout(30000);
  await page.goto(`${origin}/login`);
  await page.getByPlaceholder("Tên đăng nhập").fill(user.username);
  await page.getByPlaceholder("Mật khẩu", { exact: true }).fill("fixture-only-password");
  const loginResponse = page.waitForResponse(response => response.url() === `${origin}/api/v1/auth/login`);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  assert.ok(!("refreshToken" in await (await loginResponse).json()));
  await page.waitForURL("**/unit/dashboard");
  const cookie = (await context.cookies()).find(value => value.name === "__Host-seminar-refresh");
  assert.ok(cookie?.httpOnly && cookie.secure && cookie.sameSite === "Lax");
  assert.equal(await page.evaluate(() => document.cookie.includes("seminar-refresh")), false);
  const noStoredTokens = () => page.evaluate(() => sessionStorage.getItem("accessToken") === null && sessionStorage.getItem("refreshToken") === null && globalThis.localStorage.getItem("accessToken") === null && globalThis.localStorage.getItem("refreshToken") === null);
  assert.equal(await noStoredTokens(), true);
  await page.reload(); await page.getByRole("button", { name: "Mở tùy chọn tài khoản" }).waitFor();
  assert.equal(await noStoredTokens(), true);
  accessValid = false;
  const refreshResponse = page.waitForResponse(response => response.url() === `${origin}/api/v1/auth/refresh`);
  await page.getByRole("button", { name: "Mở hộp thư thông báo", exact: true }).click();
  assert.equal((await refreshResponse).status(), 200);
  assert.equal(await noStoredTokens(), true);
  const csrf = await context.request.post(`${origin}/api/v1/auth/refresh`, { headers: { "X-Browser-Session": "1", Origin: "https://evil.example" }, data: {} });
  assert.equal(csrf.status(), 403);
  await page.evaluate(() => { const script = document.createElement("script"); script.textContent = "globalThis.__securityInlineExecuted = true"; document.head.append(script); });
  assert.equal(await page.evaluate(() => globalThis.__securityInlineExecuted), undefined);
  await page.getByRole("button", { name: "Mở tùy chọn tài khoản" }).click();
  await page.getByRole("menuitem", { name: /Đăng xuất/ }).click();
  await page.waitForURL("**/login");
  assert.ok(!(await context.cookies()).some(value => value.name === "__Host-seminar-refresh"));
  assert.equal(await noStoredTokens(), true);
  console.log(JSON.stringify({ passed: true, checks: ["httpsHttpOnlyCookie", "noRefreshInJson", "noTokensInWebStorage", "reloadRestoresSession", "expiredAccessRefreshes", "csrfRejected", "inlineScriptBlocked", "logoutClearsCookie"], fixtureBackend: true, realDatabase: false }));
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
