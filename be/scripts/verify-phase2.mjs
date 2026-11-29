import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { mkdir, open, writeFile } from "node:fs/promises";
import { fileURLToPath, URL } from "node:url";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import process from "node:process";
import console from "node:console";
import bcrypt from "bcrypt";
import pg from "pg";
import { Redis } from "ioredis";

// Dựng hai backend thật trên DB mới, chỉ dừng container Redis local được kiểm tra tên và port.
const root = fileURLToPath(new URL("../", import.meta.url));
const adminUrl = new URL(process.env.PHASE2_ADMIN_DATABASE_URL ?? "");
const redisUrl = new URL(process.env.TEST_REDIS_URL ?? "");
assert.ok(["localhost", "127.0.0.1"].includes(adminUrl.hostname) && adminUrl.pathname === "/vc17_control_test");
assert.ok(["localhost", "127.0.0.1"].includes(redisUrl.hostname));
const container = process.env.PHASE2_REDIS_CONTAINER;
assert.match(container ?? "", /^seminar-phase2-[a-z0-9-]+$/);
assert.equal(execFileSync("docker", ["port", container, "6379/tcp"], { encoding: "utf8", windowsHide: true }).trim(), `127.0.0.1:${redisUrl.port}`);
const database = `phase2_acceptance_test_${Date.now()}`;
const url = new URL(adminUrl); url.pathname = `/${database}`;
const output = resolve(root, `.tmp/${database}`); await mkdir(output, { recursive: true });
const results = { startedAt: new Date().toISOString(), passed: false, steps: {} };
const children = []; const logs = [];
let stopped = false;
const redis = new Redis(redisUrl.href, { enableOfflineQueue: false, maxRetriesPerRequest: 1 }); redis.on("error", () => {});
const pgAdmin = new pg.Client({ connectionString: adminUrl.href });
const password = randomBytes(24).toString("hex");
const common = { ...process.env, DATABASE_URL: url.href, NODE_ENV: "test", JWT_SECRET: randomBytes(32).toString("hex"), REDIS_URL: redisUrl.href,
  RATE_LIMIT_ENABLED: "true", AUTH_CACHE_TTL_MS: "60000", DASHBOARD_CACHE_TTL_MS: "15000", SINGLE_SESSION_ENABLED: "true", SESSION_FAIL_OPEN: "true", BACKGROUND_JOBS_ENABLED: "false",
  EMAIL_ENABLED: "false", WEB_PUSH_ENABLED: "false", ZALO_ZNS_ENABLED: "false", STORAGE_ENABLED: "false", STORAGE_PROVIDER: "local", STORAGE_LOCAL_DIR: resolve(output, "evidences"), REPORT_EXPORT_PROVIDER: "local", REPORT_EXPORT_DIR: resolve(output, "reports"),
  WEB_ORIGINS: "http://127.0.0.1:5173", CORS_ORIGINS: "http://127.0.0.1:5173", PUBLIC_APP_URL: "http://127.0.0.1:5173", SWAGGER_ENABLED: "false", METRICS_ENABLED: "false" };
const request = (port, method, path, token, body) => globalThis.fetch(`http://127.0.0.1:${port}/api/v1/${path}`, {
  method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: globalThis.AbortSignal.timeout(15000),
});
async function json(port, method, path, token, body, status = 200) {
  const response = await request(port, method, path, token, body); assert.equal(response.status, status, `Mã HTTP tại ${path}`); return response.json();
}
async function run(args, env = common) {
  const log = await open(resolve(output, `command-${logs.length}.log`), "w"); logs.push(log);
  const child = spawn(process.execPath, args, { cwd: root, env, stdio: ["ignore", log.fd, log.fd], windowsHide: true });
  assert.equal(await new Promise((done, reject) => { child.once("error", reject); child.once("exit", done); }), 0);
}
try {
  await pgAdmin.connect(); await pgAdmin.query(`CREATE DATABASE "${database}"`);
  await run(["node_modules/prisma/build/index.js", "migrate", "deploy"]);
  const db = new pg.Client({ connectionString: url.href }); await db.connect();
  const unitId = randomUUID(); const adminId = randomUUID(); const userId = randomUUID(); const suffix = randomUUID().slice(0, 8);
  const adminName = `p2-admin-${suffix}`; const userName = `p2-unit-${suffix}`;
  try {
    await db.query("INSERT INTO units(id,code,name,created_at,updated_at) VALUES($1,$2,$3,now(),now())", [unitId, `P2-${suffix}`, "Đơn vị kiểm Phase 2"]);
    const hash = await bcrypt.hash(password, 4);
    for (const [id, name, role, unit] of [[adminId, adminName, "ADMIN", null], [userId, userName, "UNIT", unitId]]) await db.query("INSERT INTO users(id,username,password_hash,full_name,role,unit_id,must_change_password,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,false,now(),now())", [id, name, hash, "Nghiệm thu Phase 2", role, unit]);
  } finally { await db.end(); }
  for (const port of [3000, 3001]) {
    const log = await open(resolve(output, `backend-${port}.log`), "w"); logs.push(log);
    const child = spawn(process.execPath, ["dist/main.js"], { cwd: root, env: { ...common, PORT: String(port) }, stdio: ["ignore", log.fd, log.fd], windowsHide: true }); children.push(child);
    let healthy = false;
    for (let i = 0; i < 120; i++) {
      assert.equal(child.exitCode, null, "Backend nghiệm thu dừng sớm.");
      try { if ((await request(port, "GET", "health")).ok) { healthy = true; break; } } catch { /* Chờ app sẵn sàng. */ }
      await sleep(500);
    }
    assert.ok(healthy);
  }
  for (let i = 0; i < 6; i++) assert.equal((await request(i % 2 ? 3001 : 3000, "POST", "auth/login", undefined, { username: `p2-missing-${suffix}`, password })).status, i < 5 ? 401 : 429);
  results.steps.sharedRateLimit = { passed: true, firstFive: 401, sixthAcrossReplicas: 429 };
  const admin = await json(3000, "POST", "auth/login", undefined, { username: adminName, password });
  let user = await json(3001, "POST", "auth/login", undefined, { username: userName, password });
  await json(3001, "GET", "notifications/unread-count", user.accessToken);
  await json(3000, "PATCH", `users/${userId}/status`, admin.accessToken, { isActive: false });
  assert.equal((await request(3001, "GET", "notifications/unread-count", user.accessToken)).status, 401);
  await json(3000, "PATCH", `users/${userId}/status`, admin.accessToken, { isActive: true });
  user = await json(3001, "POST", "auth/login", undefined, { username: userName, password, force: true });
  results.steps.immediateRevocation = { passed: true, nextRequest: 401, loginAfterUnlock: 200 };
  const period = await json(3000, "POST", "evaluation-periods", admin.accessToken, { year: 2050, name: "Kỳ nghiệm thu Phase 2", maxTotalScore: 100, selfEvalStart: new Date(Date.now() + 3600000).toISOString(), selfEvalDeadline: new Date(Date.now() + 7200000).toISOString() }, 201);
  const criterion = await json(3000, "POST", `evaluation-periods/${period.id}/criteria`, admin.accessToken, { code: "C", name: "Trước sửa", maxScore: 100, sortOrder: 0, evidenceRequired: false }, 201);
  const before = Number(await redis.get(`ver:ns:{period:${period.id}}`));
  await json(3000, "PATCH", `evaluation-periods/${period.id}/criteria/${criterion.id}`, admin.accessToken, { name: "Sau sửa" });
  const current = await json(3001, "GET", `evaluation-periods/${period.id}`, admin.accessToken);
  assert.equal(current.criteria[0].name, "Sau sửa");
  const after = Number(await redis.get(`ver:ns:{period:${period.id}}`)); assert.ok(after > before);
  results.steps.configuration = { passed: true, versionBefore: before, versionAfter: after };
  // Chỉ script nghiệm thu dùng --scan để liệt kê key kiểm TTL, không có lệnh này trong app.
  const keys = execFileSync("docker", ["exec", container, "redis-cli", "--scan"], { encoding: "utf8", windowsHide: true }).trim().split(/\r?\n/).filter(Boolean);
  const ttls = await Promise.all(keys.map(key => redis.pttl(key)));
  assert.ok(keys.every((key, i) => ttls[i] !== -1 || /(?:^|:)ver:ns:/.test(key)));
  const memory = await redis.info("memory"); await redis.info("keyspace");
  results.steps.ttl = { passed: true, keys: keys.length, nonExpiringVersions: ttls.filter(ttl => ttl === -1).length, usedMemoryBytes: Number(/^used_memory:(\d+)/m.exec(memory)?.[1]) };
  await json(3001, "GET", "notifications/unread-count", user.accessToken);
  execFileSync("docker", ["stop", container], { stdio: "ignore", windowsHide: true }); stopped = true;
  assert.equal((await request(3001, "GET", "notifications/unread-count", user.accessToken)).status, 200);
  assert.equal((await request(3000, "POST", "auth/login", undefined, { username: `p2-missing-${suffix}`, password })).status, 401);
  await json(3000, "PATCH", `users/${userId}/status`, admin.accessToken, { isActive: false });
  execFileSync("docker", ["start", container], { stdio: "ignore", windowsHide: true }); stopped = false;
  for (let i = 0; i < 60 && redis.status !== "ready"; i++) await sleep(250);
  assert.equal(redis.status, "ready");
  for (const port of [3000, 3001]) {
    let restored = false;
    for (let i = 0; i < 60; i++) {
      if ((await json(port, "GET", "health")).redis === "up") { restored = true; break; }
      await sleep(250);
    }
    assert.ok(restored, "Backend chưa phục hồi kết nối Redis.");
  }
  assert.equal((await request(3001, "GET", "notifications/unread-count", user.accessToken)).status, 401, "Phục hồi Redis không hồi sinh quyền cũ");
  results.steps.outage = { passed: true, readFromDb: 200, limiterFailsOpen: 401, revokedDuringOutageStillRejectedAfterRecovery: 401 };
  results.passed = true;
  console.log("Đạt cả năm kịch bản Phase 2 với hai backend cổng 3000/3001, PostgreSQL và Redis thật.");
} catch (error) {
  results.error = error instanceof assert.AssertionError ? { code: error.code, message: error.message } : { message: "Bước nghiệm thu chưa đạt; xem log private." };
  process.exitCode = 1;
} finally {
  if (stopped) execFileSync("docker", ["start", container], { stdio: "ignore", windowsHide: true });
  for (const child of children) child.kill("SIGTERM");
  for (const child of children) if (child.exitCode === null) await Promise.race([new Promise(done => child.once("exit", done)), sleep(10000)]);
  await redis.quit().catch(() => redis.disconnect()); await pgAdmin.end();
  for (const log of logs) await log.close();
  results.finishedAt = new Date().toISOString();
  await writeFile(resolve(output, "result.json"), JSON.stringify(results, null, 2));
  console.log(`Bằng chứng: ${resolve(output, "result.json")}`);
}
