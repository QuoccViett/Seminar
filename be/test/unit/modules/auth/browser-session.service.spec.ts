import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { HttpException } from "@nestjs/common";
import express from "express";
import { randomBytes } from "node:crypto";
import { BrowserSessionService } from "../../../../src/modules/auth/browser-session.service.js";
import { AuthController } from "../../../../src/modules/auth/auth.controller.js";

test("HTTP browser session: HttpOnly, CSRF, rotation, logout và API client", async () => {
  const browser = new BrowserSessionService(new ConfigService({ NODE_ENV: "production", WEB_ORIGINS: "https://demo.example.test", JWT_REFRESH_TTL_SECONDS: 600 }));
  let refreshToken = randomBytes(48).toString("base64url");
  let calls = 0;
  const pair = () => ({ accessToken: "access-test", refreshToken, user: { id: "test-user" } });
  const service = {
    login: async () => { calls++; return pair(); },
    refresh: async (body: { refreshToken?: string }) => {
      calls++;
      assert.equal(body.refreshToken, refreshToken);
      refreshToken = randomBytes(48).toString("base64url");
      return pair();
    },
    logout: async (body: { refreshToken?: string }) => { calls++; assert.equal(body.refreshToken, refreshToken); return { success: true }; },
  };
  const controller = new AuthController(service as never, browser);
  const app = express(); app.use(express.json());
  for (const action of ["login", "refresh", "logout"] as const) {
    app.post(`/auth/${action}`, async (req, res) => {
      try { res.json(action === "login" ? await controller.login(req.body, req.ip, req, res) : await controller[action](req.body, req, res)); }
      catch (error) { res.status(error instanceof HttpException ? error.getStatus() : 500).json({ rejected: true }); }
    });
  }
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const headers = { "Content-Type": "application/json", "X-Browser-Session": "1", Origin: "https://demo.example.test" };
  const post = (path: string, extra = {}, body = {}) => fetch(`${base}/auth/${path}`, { method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(body) });
  try {
    for (const Origin of ["https://evil.example", "null", ""]) {
      assert.equal((await post("login", { Origin })).status, 403);
    }
    assert.equal(calls, 0, "CSRF phải bị chặn trước khi tạo phiên");
    const login = await post("login");
    assert.equal(login.status, 200);
    const loginBody = await login.json() as Record<string, unknown>;
    assert.equal(loginBody.refreshCookie, true);
    assert.ok(!("refreshToken" in loginBody));
    const cookie = login.headers.get("set-cookie")!;
    assert.match(cookie, /__Host-seminar-refresh=/);
    assert.match(cookie, /HttpOnly/); assert.match(cookie, /Secure/); assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Path=\//); assert.ok(!cookie.includes("Domain="));
    const Cookie = cookie.split(";")[0]!;
    const before = calls;
    assert.equal((await post("refresh", {}, { refreshToken })).status, 401, "body không được thay cookie của browser");
    assert.equal((await post("refresh", { Cookie, Origin: "https://evil.example" })).status, 403);
    assert.equal((await post("refresh", { Cookie: `${Cookie}; ${Cookie}` })).status, 401);
    assert.equal(calls, before);
    const refreshed = await post("refresh", { Cookie });
    assert.equal(refreshed.status, 200);
    assert.notEqual(refreshed.headers.get("set-cookie")!.split(";")[0], Cookie);
    assert.ok(!("refreshToken" in (await refreshed.json() as object)));
    const logout = await post("logout", { Cookie: refreshed.headers.get("set-cookie")!.split(";")[0]! });
    assert.equal(logout.status, 200); assert.match(logout.headers.get("set-cookie")!, /Expires=Thu, 01 Jan 1970/);
    const api = await fetch(`${base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal((await api.json() as { refreshToken: string }).refreshToken, refreshToken);
    assert.equal(api.headers.get("set-cookie"), null);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
