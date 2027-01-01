import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { installHttpSecurity, redisRateLimitStore, type RateLimitStoreFactory } from "../../../../src/common/middleware/http-security.js";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";

test("HTTP giới hạn login theo username chuẩn hóa, trả tiếng Việt và không cache", async () => {
  const app = express(); app.use(express.json({ limit: "1mb" }));
  installHttpSecurity(app, { trustProxy: false, rateLimit: true, loginLimit: 2 });
  app.post("/api/v1/auth/login", (_req, res) => res.sendStatus(200));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  const request = (username: string) => fetch(`http://127.0.0.1:${port}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.51.100.10" }, body: JSON.stringify({ username }) });
  try {
    assert.equal((await request(" Test ")).status, 200);
    assert.equal((await request("test")).status, 200);
    const blocked = await request("TEST");
    assert.equal(blocked.status, 429); assert.equal(blocked.headers.get("cache-control"), "no-store");
    assert.ok(blocked.headers.get("retry-after"));
    assert.equal((await blocked.json() as { code: string }).code, "RATE_LIMITED");
    assert.equal((await request("different")).status, 200);
  } finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
});

test("hai instance chia sẻ hạn mức Redis, prefix riêng và mọi key có TTL", { skip: !process.env.TEST_REDIS_URL }, async () => {
  const redis = new Redis(process.env.TEST_REDIS_URL!, { maxRetriesPerRequest: 2 });
  await new Promise<void>(resolve => redis.once("ready", resolve));
  const prefix = `test:${randomUUID()}:`;
  const factory = redisRateLimitStore(redis);
  const prefixes: string[] = [];
  const store: RateLimitStoreFactory = key => { prefixes.push(key); return factory(prefix + key); };
  const servers = [0, 1].map(() => {
    const app = express(); app.use(express.json());
    installHttpSecurity(app, { trustProxy: false, rateLimit: true, loginLimit: 2 }, store);
    app.post("/api/v1/auth/login", (_req, res) => res.sendStatus(200));
    app.post("/api/v1/auth/refresh", (_req, res) => res.sendStatus(200));
    return app.listen(0, "127.0.0.1");
  });
  await Promise.all(servers.map(server => new Promise<void>(resolve => server.once("listening", resolve))));
  const request = (i: number, path = "login") => fetch(`http://127.0.0.1:${(servers[i]!.address() as { port: number }).port}/api/v1/auth/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "shared" }) });
  try {
    assert.equal((await request(0)).status, 200);
    assert.equal((await request(1)).status, 200);
    assert.equal((await request(0)).status, 429);
    assert.equal((await request(1, "refresh")).status, 200);
    assert.equal(new Set(prefixes).size, 15);
    for (const key of [`${prefix}rl:login-user:${createHash("sha256").update("shared").digest("hex")}`, `${prefix}rl:login-ip:127.0.0.1`, `${prefix}rl:refresh:127.0.0.1`]) assert.ok(await redis.pttl(key) > 0);
  } finally {
    await Promise.all(servers.map(server => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))));
    await redis.del(`${prefix}rl:login-user:${createHash("sha256").update("shared").digest("hex")}`, `${prefix}rl:login-ip:127.0.0.1`, `${prefix}rl:refresh:127.0.0.1`);
    await redis.quit();
  }
});

test("mỗi challenge đăng nhập có hạn mức riêng, mã sai không chặn challenge của tài khoản khác", async () => {
  const app = express(); app.use(express.json());
  installHttpSecurity(app, { trustProxy: false, rateLimit: true, loginLimit: 2 });
  app.post("/api/v1/auth/login/verify", (_req, res) => res.sendStatus(200));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const request = (challengeToken: string) => fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1/auth/login/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ challengeToken, otp: "111111" }) });
  try {
    assert.equal((await request("challenge-a")).status, 200);
    assert.equal((await request("challenge-a")).status, 200);
    assert.equal((await request("challenge-a")).status, 429);
    assert.equal((await request("challenge-b")).status, 200);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("store lỗi chặn đăng nhập bằng 503 và không phản chiếu lỗi nội bộ", async () => {
  const app = express(); app.use(express.json());
  const store: RateLimitStoreFactory = () => ({ increment: async () => { throw new Error("Kho thử không khả dụng."); }, decrement: async () => {}, resetKey: async () => {} });
  installHttpSecurity(app, { trustProxy: false, rateLimit: true, loginLimit: 1 }, store);
  app.post("/api/v1/auth/login", (_req, res) => res.sendStatus(200));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(response.status, 503);
    const payload = await response.json() as { code: string };
    assert.equal(payload.code, "RATE_LIMIT_STORE_UNAVAILABLE");
    assert.ok(!JSON.stringify(payload).includes("Kho thử"));
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("proxy tin cậy chỉ đọc IP gần nhất ngoài mạng tin cậy", async () => {
  const app = express();
  installHttpSecurity(app, { trustProxy: "loopback,linklocal,uniquelocal", rateLimit: true });
  app.get("/ip", (req, res) => res.json({ ip: req.ip }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/ip`, { headers: { "X-Forwarded-For": "198.51.100.20, 203.0.113.10, 10.0.0.3" } });
    assert.deepEqual(await response.json(), { ip: "203.0.113.10" });
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});

test("SEC-L01: giới hạn số lần đăng nhập thất bại theo IP độc lập với username (chống password spraying)", async () => {
  const app = express(); app.use(express.json());
  installHttpSecurity(app, { trustProxy: false, rateLimit: true, loginLimit: 5, loginFailIpLimit: 3, loginFailWindowMs: 60_000 });
  app.post("/api/v1/auth/login/start", (_req, res) => res.status(401).json({ code: "INVALID_CREDENTIALS" }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  const attempt = (username: string) => fetch(`http://127.0.0.1:${port}/api/v1/auth/login/start`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password: "wrong" }) });
  try {
    assert.equal((await attempt("probe-1")).status, 401);
    assert.equal((await attempt("probe-2")).status, 401);
    assert.equal((await attempt("probe-3")).status, 401);
    assert.equal((await attempt("probe-4")).status, 429);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
