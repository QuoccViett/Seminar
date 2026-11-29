import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import process from "node:process";
import console from "node:console";
import { Buffer } from "node:buffer";
import { URL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import bcrypt from "bcrypt";
import pg from "pg";
import { Redis } from "ioredis";
import { chromium } from "playwright";

// Chỉ dùng cấu hình private của bộ compose nghiệm thu riêng; không đọc .env ứng dụng.
assert.ok(process.env.PHASE1_CONFIG_PATH, "Cần PHASE1_CONFIG_PATH trỏ cấu hình nghiệm thu private.");
const configPath = resolve(process.env.PHASE1_CONFIG_PATH);
const config = JSON.parse(await readFile(configPath, "utf8"));
assert.match(config.project, /^seminar-phase1-[a-z0-9-]+$/);
const container = `${config.project}-redis-1`;
const label = execFileSync("docker", ["inspect", "--format", '{{index .Config.Labels "com.docker.compose.project"}}', container], { encoding: "utf8" }).trim();
assert.equal(label, config.project, "Chỉ được dừng Redis thuộc compose nghiệm thu.");
const origin = process.env.PHASE1_APP_URL ?? "https://localhost:8446";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const api = `http://127.0.0.1:${config.port}/api/v1`;
const db = new pg.Client({ connectionString: `postgresql://seminar_owner:${config.owner}@127.0.0.1:${config.pgPort}/seminar` });
const redis = new Redis(`redis://:${config.redis}@127.0.0.1:${config.redisPort}`, { maxRetriesPerRequest: 2 });
redis.on("error", () => {});
const password = randomBytes(24).toString("hex");
const runId = randomUUID();
const results = { runId, startedAt: new Date().toISOString(), passed: false, scenarios: {}, hidden: {} };
const request = (path, body, token) => globalThis.fetch(`${api}/${path}`, {
  method: body === undefined ? "GET" : "POST",
  headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const identities = [];
let browser;
let redisStopped = false;
let stage = "chuẩn bị dữ liệu";
try {
  await db.connect();
  const hash = await bcrypt.hash(password, 12);
  const unitId = randomUUID();
  await db.query("INSERT INTO units(id,code,name,created_at,updated_at) VALUES($1,$2,$3,now(),now())", [unitId, `P1-${runId}`, "Đơn vị nghiệm thu Phase 1"]);
  for (let i = 0; i < 13; i++) {
    const identity = { id: randomUUID(), username: `phase1-${runId}-${i}`, role: i === 0 ? "UNIT" : "ADMIN" };
    await db.query("INSERT INTO users(id,username,password_hash,full_name,role,unit_id,must_change_password,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,now(),now())", [identity.id, identity.username, hash, "Nghiệm thu Phase 1", identity.role, i === 0 ? unitId : null, i >= 2]);
    identities.push(identity);
  }
  browser = await chromium.launch();
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const login = async (page, identity) => {
    await page.goto(`${origin}/login`);
    await page.getByPlaceholder("Tên đăng nhập").fill(identity.username);
    await page.getByPlaceholder("Mật khẩu", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  };
  const conflict = async page => {
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Hủy", exact: true }).waitFor();
    return dialog;
  };
  const exercise = async identity => {
    stage = `phiên ${identity.role}`;
    const role = identity.role.toLowerCase();
    const a = await context.newPage(); const b = await context.newPage();
    const incognito = await browser.newContext({ ignoreHTTPSErrors: true }); const privateTab = await incognito.newPage();
    await login(a, identity); await a.waitForURL(`**/${role}/**`);
    await login(b, identity); await (await conflict(b)).getByRole("button", { name: "Hủy", exact: true }).click();
    await a.reload(); await a.waitForURL(`**/${role}/**`);
    await login(privateTab, identity); await (await conflict(privateTab)).getByRole("button", { name: "Hủy", exact: true }).click();
    await b.getByRole("button", { name: "Đăng nhập", exact: true }).click();
    await (await conflict(b)).getByRole("button", { name: "Đồng ý", exact: true }).click(); await b.waitForURL(`**/${role}/**`);
    await a.reload(); await a.getByText("Tài khoản vừa đăng nhập ở nơi khác", { exact: true }).waitFor();
    await a.reload(); await a.waitForURL("**/login");
    for (let i = 0; i < 3; i++) { await b.reload(); await b.waitForURL(`**/${role}/**`); }
    await a.close(); await incognito.close();
    results.scenarios[role] = { login: true, secondTabCancel: true, incognitoCancel: true, forceReplacesOldSession: true, oldTabReloadRejected: true, repeatedReloadKeepsSession: true };
    console.log(`Đạt đăng nhập, hủy, giành phiên và F5: ${identity.role}.`);
    return b;
  };
  const unitPage = await exercise(identities[0]);
  stage = "hết hạn phiên sau đóng tab";
  const key = `sess:${identities[0].id}`;
  const touched = await redis.ttl(key);
  assert.ok(touched >= 55 && touched <= 60, "Bước TTL cần backend SESSION_TTL_SECONDS=60.");
  await unitPage.close(); await sleep(2200);
  assert.ok(await redis.ttl(key) < touched, "TTL phải giảm sau khi đóng tab.");
  for (let i = 0; i < 4; i++) { await sleep(16_000); console.log(`Đang chờ hết TTL: ${(i + 1) * 16} giây.`); }
  assert.equal(await redis.exists(key), 0);
  const again = await context.newPage(); await login(again, identities[0]); await again.waitForURL("**/unit/**"); await again.close();
  results.scenarios.expiry = { configuredTtl: 60, sliding: true, closedWithoutLogout: true, keyExpired: true, loginAfterExpiry: true };
  const adminPage = await exercise(identities[1]); await adminPage.close();
  await browser.close(); browser = undefined;

  // Chuyển về TTL mặc định trước bài ẩn ba phút; khoảng đệm tránh race đúng giây hết TTL.
  const composeEnv = resolve(dirname(configPath), "compose.env");
  const envText = await readFile(composeEnv, "utf8");
  await writeFile(composeEnv, envText.replace(/^SESSION_TTL_SECONDS=.*$/m, "SESSION_TTL_SECONDS=300"));
  execFileSync("docker", ["compose", "--env-file", composeEnv, "-p", config.project, "-f", resolve("../deploy/compose.yml"), "-f", resolve(dirname(configPath), "compose.override.yml"), "up", "-d", "--no-deps", "--wait", "backend"], { stdio: "ignore" });
  console.log("Backend nghiệm thu đã trở về TTL 300 giây.");

  // Target ẩn thật của Chrome; không sửa document.hidden hoặc giả lập đồng hồ/heartbeat.
  stage = "heartbeat khi ẩn trang";
  const profile = resolve(dirname(configPath), `hidden-chrome-${runId}`);
  const child = spawn(chromium.executablePath(), ["--remote-debugging-port=0", `--user-data-dir=${profile}`, ...(process.platform === "linux" ? ["--no-sandbox"] : []), "--ignore-certificate-errors", "--no-first-run", "--no-default-browser-check", "--window-position=-2000,-2000", "about:blank"], { windowsHide: true, stdio: "ignore" });
  let socket;
  try {
    let metadata;
    for (let i = 0; i < 100; i++) {
      try {
        const port = (await readFile(resolve(profile, "DevToolsActivePort"), "utf8")).split("\n")[0].trim();
        assert.match(port, /^\d+$/);
        metadata = await (await globalThis.fetch(`http://127.0.0.1:${port}/json/version`)).json(); break;
      } catch { await sleep(250); }
    }
    assert.ok(metadata, "Chrome CDP chưa sẵn sàng.");
    socket = new globalThis.WebSocket(metadata.webSocketDebuggerUrl);
    await new Promise(r => socket.addEventListener("open", r, { once: true }));
    const pending = new Map(); let sequence = 0;
    const heartbeats = []; const profileResponses = [];
    socket.addEventListener("message", event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const entry = pending.get(message.id); if (!entry) return;
        pending.delete(message.id);
        if (message.error) entry.reject(new Error(message.error.message)); else entry.resolve(message.result);
      } else if (message.method === "Network.responseReceived" && message.params.response.url.endsWith("/api/v1/auth/heartbeat")) {
        heartbeats.push({ at: new Date().toISOString(), status: message.params.response.status });
      } else if (message.method === "Network.responseReceived" && message.params.response.url.endsWith("/api/v1/auth/me")) {
        profileResponses.push(message.params.response.status);
      }
    });
    const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++sequence; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
    const { targetId } = await call("Target.createTarget", { url: `${origin}/login`, hidden: true, background: true });
    const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
    await call("Network.enable", {}, sessionId);
    const evaluate = async expression => {
      const result = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
      assert.ok(!result.exceptionDetails, "JavaScript trình duyệt nghiệm thu thất bại."); return result.result.value;
    };
    const until = async expression => { for (let i = 0; i < 120; i++) { if (await evaluate(expression)) return; await sleep(250); } throw new Error("Hết thời gian chờ giao diện."); };
    await until('!!document.querySelector(\'input[placeholder="Tên đăng nhập"]\')');
    await evaluate('document.querySelector(\'input[placeholder="Tên đăng nhập"]\').focus()');
    await call("Input.insertText", { text: identities[2].username }, sessionId);
    await evaluate('document.querySelector(\'input[placeholder="Mật khẩu"]\').focus()');
    await call("Input.insertText", { text: password }, sessionId);
    await evaluate('document.querySelector(\'button[type="submit"]\').click()');
    await until('location.pathname === "/change-password"');
    const samples = []; const started = Date.now();
    for (let i = 0; i < 10; i++) {
      const state = await evaluate("document.visibilityState"); assert.equal(state, "hidden");
      samples.push({ elapsedMs: Date.now() - started, state });
      if (i < 9) { await sleep(21_000); console.log(`Tab thực sự ẩn: ${(i + 1) * 21} giây.`); }
    }
    // Trình duyệt có thể gộp hoặc trì hoãn timer nền; vẫn đòi đủ ba phản hồi thật.
    // Chỉ kéo dài thời gian ẩn, không rút ngắn ba phút hoặc dùng đồng hồ giả.
    while (heartbeats.length < 3 && Date.now() - started < 270_000) {
      await sleep(5000);
      const state = await evaluate("document.visibilityState"); assert.equal(state, "hidden");
      samples.push({ elapsedMs: Date.now() - started, state });
    }
    results.hidden = { method: "Chrome CDP hidden background target; native visibility; real timers and HTTP", elapsedMs: Date.now() - started, samples, heartbeats, reloadKeptSession: false };
    assert.ok(Date.now() - started >= 180_000);
    assert.ok(heartbeats.length >= 3 && heartbeats.every(beat => beat.status === 204), "Phải có ít nhất ba heartbeat thực sự trả 204 khi ẩn.");
    const hiddenTtl = await redis.ttl(`sess:${identities[2].id}`); assert.ok(hiddenTtl > 250);
    const profileCount = profileResponses.length;
    await call("Page.reload", {}, sessionId);
    for (let i = 0; i < 120 && profileResponses.length === profileCount; i++) await sleep(250);
    assert.ok(profileResponses.length > profileCount && profileResponses.at(-1) === 200, "F5 phải xác thực lại /auth/me thành công.");
    await until('location.pathname === "/change-password" && !!document.querySelector(\'input[placeholder="Mật khẩu hiện tại"]\')');
    results.hidden = { ...results.hidden, elapsedMs: Date.now() - started, ttlAfter: hiddenTtl, reloadKeptSession: true };
    socket.send(JSON.stringify({ id: ++sequence, method: "Browser.close" })); await sleep(500);
  } finally { socket?.close(); child.kill(); }
  console.log("Đạt ẩn thực sự trên ba phút và heartbeat thật.");

  stage = "đổi mật khẩu và nhiều tài khoản cùng IP";
  const sessions = [];
  for (const identity of identities.slice(3)) {
    const response = await request("auth/login", { username: identity.username, password }); assert.equal(response.status, 200);
    sessions.push(await response.json());
  }
  const beats = await Promise.all(Array.from({ length: 50 }, (_, i) => request("auth/heartbeat", {}, sessions[i % sessions.length].accessToken)));
  assert.ok(beats.every(response => response.status === 204));
  const before = sessions[0]; assert.equal(before.user.mustChangePassword, true);
  const changedResponse = await request("auth/change-password", { currentPassword: password, newPassword: randomBytes(24).toString("hex") }, before.accessToken);
  assert.equal(changedResponse.status, 200); const changed = await changedResponse.json();
  const sid = token => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).sid;
  assert.equal(sid(before.accessToken), sid(changed.accessToken));
  results.scenarios.passwordAndNat = { accounts: sessions.length, sameIpHeartbeats: beats.length, all204: true, passwordKeepsSid: true };
  stage = "Redis gián đoạn và phục hồi";
  execFileSync("docker", ["stop", container], { stdio: "ignore" }); redisStopped = true;
  const health = await request("health"); assert.equal(health.status, 200); assert.equal((await health.json()).redis, "down");
  assert.equal((await request("auth/me", undefined, changed.accessToken)).status, 200);
  execFileSync("docker", ["start", container], { stdio: "ignore" }); redisStopped = false;
  let recovered = false;
  for (let i = 0; i < 60; i++) {
    await sleep(500); const health = await request("health");
    if (health.ok && (await health.json()).redis === "up") { recovered = true; break; }
  }
  assert.ok(recovered); assert.equal((await request("auth/me", undefined, changed.accessToken)).status, 200);
  results.scenarios.outage = { health200RedisDown: true, failOpen: true, redisRecovered: true, aofPreservedSession: true };
  results.passed = true;
} catch (error) {
  results.failedStage = stage;
  results.failureKind = error instanceof Error ? error.name : "UnknownError";
  process.exitCode = 1;
  console.error("Nghiệm thu Phase 1 chưa đạt; xem kết quả JSON không chứa credential.");
} finally {
  if (redisStopped) execFileSync("docker", ["start", container], { stdio: "ignore" });
  await browser?.close(); redis.disconnect(); await db.end();
  results.finishedAt = new Date().toISOString();
  if (process.env.PHASE1_RESULTS_PATH) {
    await mkdir(dirname(resolve(process.env.PHASE1_RESULTS_PATH)), { recursive: true });
    await writeFile(resolve(process.env.PHASE1_RESULTS_PATH), JSON.stringify(results, null, 2));
  }
}
console.log(JSON.stringify(results));
