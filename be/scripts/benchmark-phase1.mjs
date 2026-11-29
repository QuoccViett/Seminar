import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { mkdir, open, readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import process from "node:process";
import console from "node:console";
import os from "node:os";
import { summarizeCpuProfile } from "./summarize-cpu-profile.mjs";

// Hai database/container mới; không đọc .env hoặc dùng DATABASE_URL của ứng dụng đang chạy.
assert.equal(process.platform, "linux", "Bài đo này cần Linux và Docker host networking.");
const root = fileURLToPath(new URL("../../", import.meta.url));
const backend = resolve(root, "be");
const profileOnly = process.env.LOAD_BENCH_PROFILE_ONLY === "true";
const phase = ["phase2", "phase3"].includes(process.env.LOAD_BENCH_PHASE) ? process.env.LOAD_BENCH_PHASE : "phase1";
const baseline = resolve(process.env.LOAD_BENCH_BASELINE_PATH ?? "", "be");
assert.ok(process.env.LOAD_BENCH_BASELINE_PATH && baseline !== backend, "Cần checkout main riêng trong LOAD_BENCH_BASELINE_PATH.");
const output = resolve(root, `be/.tmp/${phase}-load-results`);
const privateDir = resolve(root, `be/.tmp/${phase}-load-private`);
for (const directory of [output, privateDir]) {
  let files = [];
  try { files = await readdir(directory); } catch (error) { if (error.code !== "ENOENT") throw error; }
  assert.equal(files.length, 0, "Cần thư mục kết quả mới; không ghi đè bằng chứng lượt cũ.");
  await mkdir(directory, { recursive: true, mode: 0o700 });
}
const secret = () => randomBytes(32).toString("hex");
const secrets = { owner: secret(), app: secret(), redis: secret(), jwt: secret(), metrics: secret(), initial: secret() };
const tag = `seminar-phase1-bench-${process.pid}-${randomUUID().slice(0, 8)}`;
const pgName = `${tag}-pg`; const redisName = `${tag}-redis`;
const pgPort = 55436; const redisPort = 56379; const apiPort = 53001;
const baseUrl = `http://127.0.0.1:${apiPort}`;
const image = "grafana/k6:2.4.0";
const commands = []; const created = [];
const result = { startedAt: new Date().toISOString(), mode: profileOnly ? "cpu-diagnostic-only" : "acceptance", passed: false, versions: {}, commands };
let server; let serverExit; let serverLog;
let worker; let workerExit; let workerLog;

/** Ghi log tiến trình vào thư mục private, chỉ in nhãn cố định và mã thoát. */
async function run(label, command, args, options = {}) {
  const log = await open(resolve(privateDir, `${label}.log`), "w"); const started = Date.now();
  try {
    const child = spawn(command, args, { cwd: options.cwd ?? root, env: { ...process.env, ...options.env }, stdio: ["ignore", log.fd, log.fd] });
    const code = await new Promise((done, reject) => { child.once("error", reject); child.once("exit", value => done(value ?? 1)); });
    commands.push({ label, exitCode: code, durationMs: Date.now() - started });
    console.log(`${label}: ${code === 0 ? "ĐẠT" : "CHƯA ĐẠT"}`);
    if (code !== 0 && !options.allowFailure) throw new Error(`Không đạt bước ${label}; xem kết quả an toàn đã lưu.`);
    return code;
  } finally { await log.close(); }
}
const ownerUrl = database => `postgresql://seminar_owner:${secrets.owner}@127.0.0.1:${pgPort}/${database}`;
const appUrl = database => `postgresql://seminar_app:${secrets.app}@127.0.0.1:${pgPort}/${database}`;
const common = {
  NODE_ENV: "test", TZ: "UTC", JWT_SECRET: secrets.jwt, JWT_ISSUER: "seminar", JWT_AUDIENCE: "seminar-client",
  REDIS_URL: `redis://:${secrets.redis}@127.0.0.1:${redisPort}`, SINGLE_SESSION_ENABLED: "true", SESSION_TTL_SECONDS: "300", SESSION_FAIL_OPEN: "true",
  BACKGROUND_QUEUE_ENABLED: phase === "phase3" ? "true" : "false",
  RATE_LIMIT_ENABLED: "true", TRUST_PROXY: "", BACKGROUND_JOBS_ENABLED: "true", DB_POOL_MAX: "20", UV_THREADPOOL_SIZE: "8", AUTH_CACHE_TTL_MS: "5000",
  METRICS_ENABLED: "true", METRICS_TOKEN: secrets.metrics, INITIAL_ACCOUNT_PASSWORD: secrets.initial,
  EMAIL_ENABLED: "false", WEB_PUSH_ENABLED: "false", ZALO_ZNS_ENABLED: "false", STORAGE_ENABLED: "false", STORAGE_PROVIDER: "local", REPORT_EXPORT_PROVIDER: "local",
  WEB_ORIGINS: "http://127.0.0.1:5173", CORS_ORIGINS: "http://127.0.0.1:5173", PUBLIC_APP_URL: "http://127.0.0.1:5173", SWAGGER_ENABLED: "false", ENABLE_DEMO_TOOLS: "false",
};

async function stopServer() {
  if (worker) {
    const child = worker; worker = undefined; child.kill("SIGTERM");
    await Promise.race([workerExit, sleep(60_000, undefined, { ref: false })]);
    if (child.exitCode === null && child.signalCode === null) { child.kill("SIGKILL"); await workerExit; }
    await workerLog.close(); workerLog = undefined;
  }
  if (!server) return;
  const child = server; server = undefined;
  child.kill("SIGTERM");
  await Promise.race([serverExit, sleep(15_000, undefined, { ref: false })]);
  if (child.exitCode === null && child.signalCode === null) { child.kill("SIGKILL"); await serverExit; }
  await serverLog.close(); serverLog = undefined;
}
async function metrics() {
  const response = await globalThis.fetch(`${baseUrl}/metrics`, { headers: { authorization: `Bearer ${secrets.metrics}` }, signal: globalThis.AbortSignal.timeout(5000) });
  assert.equal(response.status, 200); return response.text();
}

/** Đếm query thực cho 25 lệnh ghi sau warm-up, không đưa token hay nội dung vào bằng chứng. */
async function writeQueryProbe(fixturePath) {
  const fixture = JSON.parse(await readFile(fixturePath, "utf8"));
  const user = fixture.units[0];
  const url = `${baseUrl}/api/v1/evaluations/${user.evaluationId}/scores/${fixture.criterionId}/self`;
  const save = index => globalThis.fetch(url, { method: "PUT", headers: { authorization: `Bearer ${user.token}`, "content-type": "application/json" }, body: JSON.stringify({ selfScore: 30, selfNote: `LOAD:${fixture.runId}:${user.unitId}:probe-${index}` }) });
  assert.equal((await save(-1)).status, 200);
  const count = text => Number(/^seminar_db_query_duration_seconds_count (\d+)$/m.exec(text)?.[1] ?? NaN);
  const before = count(await metrics());
  for (let i = 0; i < 25; i++) assert.equal((await save(i)).status, 200);
  const after = count(await metrics());
  assert.ok(Number.isFinite(before) && after > before, "Thiếu metric đếm query PostgreSQL.");
  return { writes: 25, queries: after - before, queriesPerWrite: (after - before) / 25 };
}
async function measure(name, users, fixture) {
  const args = ["run", "--rm", "--network", "host", "--user", `${process.getuid()}:${process.getgid()}`, "-e", "K6_NO_USAGE_REPORT=true",
    "--mount", `type=bind,source=${root},target=/work,readonly`, "--mount", `type=bind,source=${fixture},target=/fixture.json,readonly`,
    "--mount", `type=bind,source=${output},target=/results`, image, "run", "--quiet", "-e", "FIXTURE_PATH=/fixture.json", "-e", `TARGET_VUS=${users}`,
    "--summary-export", `/results/${name}-${users}-summary.json`];
  if (users === 5) args.push("-e", "RAMP_DURATION=2s", "-e", "HOLD_DURATION=15s");
  else if (profileOnly) args.push("-e", "RAMP_DURATION=10s", "-e", "HOLD_DURATION=60s");
  if (phase === "phase3") args.push("-e", "REPORT_EXPORT_BURST=true");
  args.push("/work/be/test/load/workload.k6.js");
  const samples = []; let finished = false;
  const sampling = (async () => {
    while (!finished) {
      try {
        const data = await metrics();
        const workerResources = worker ? execFileSync("ps", ["-p", String(worker.pid), "-o", "%cpu=,rss="], { encoding: "utf8" }).trim().split(/\s+/).map(Number) : undefined;
        samples.push({ at: new Date().toISOString(), metrics: data.split("\n").filter(line => /^(seminar_|process_(cpu|resident)|nodejs_(heap|eventloop))/.test(line)),
          ...(workerResources && { worker: { cpuPercentLifetime: workerResources[0], rssBytes: workerResources[1] * 1024 } }) });
      } catch { samples.push({ at: new Date().toISOString(), unavailable: true }); }
      if (!finished) await sleep(10_000);
    }
  })();
  let code;
  try { code = await run(`${name}-${users}`, "docker", args, { allowFailure: true }); }
  finally {
    finished = true; await sampling;
    await writeFile(resolve(output, `${name}-${users}-resources.json`), JSON.stringify(samples, null, 2));
    try { await writeFile(resolve(output, `${name}-${users}-metrics.txt`), await metrics()); } catch { /* Thiếu metric không được suy thành số 0. */ }
  }
  return code;
}

try {
  await writeFile(resolve(output, "environment.json"), JSON.stringify({ node: process.version, platform: os.platform(), arch: os.arch(), cpus: os.availableParallelism(), memoryBytes: os.totalmem(), cpu: os.cpus()[0]?.model, k6Image: image,
    currentCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(), baselineCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: baseline, encoding: "utf8" }).trim(),
    model: profileOnly ? "Chẩn đoán CPU, không nghiệm thu: 1000 VU, ramp 10 giây/mức, giữ 60 giây" : "1000 VU, 80% đọc / 20% ghi, nghỉ 1–3 giây, ramp 30 giây/mức và giữ 1000 trong 3 phút", rateLimit: true, pool: 20, authCacheTtlMs: phase === "phase3" ? 60000 : 5000,
    ...(phase === "phase3" && { concurrentReportExports: 5, workerConcurrency: 2, workerDbPoolMax: 5 }),
  }, null, 2));
  await run("postgres-start", "docker", ["run", "--rm", "-d", "--name", pgName, "-p", `127.0.0.1:${pgPort}:5432`, "-e", "POSTGRES_PASSWORD", "-e", "POSTGRES_USER=seminar_owner", "-e", "POSTGRES_DB=seminar",
    "--mount", `type=bind,source=${resolve(root, "deploy/app-role.sql")},target=/app-role.sql,readonly`, "postgres:16-alpine", "postgres", "-c", "shared_preload_libraries=pg_stat_statements"], { env: { POSTGRES_PASSWORD: secrets.owner } }); created.push(pgName);
  await run("redis-start", "docker", ["run", "--rm", "-d", "--name", redisName, "-p", `127.0.0.1:${redisPort}:6379`, "redis:7-alpine", "redis-server", "--requirepass", secrets.redis, "--maxmemory", "512mb", "--maxmemory-policy", "noeviction", "--appendonly", "yes", "--appendfsync", "everysec"]); created.push(redisName);
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (await run("postgres-ready", "docker", ["exec", pgName, "pg_isready", "-U", "seminar_owner", "-d", "seminar"], { allowFailure: true }) === 0) { ready = true; break; }
    await sleep(500);
  }
  assert.ok(ready, "PostgreSQL kiểm tải chưa sẵn sàng.");
  await run("redis-ready", "docker", ["exec", "-e", "REDISCLI_AUTH", redisName, "redis-cli", "ping"], { env: { REDISCLI_AUTH: secrets.redis } });
  await run("k6-image", "docker", ["pull", image]);
  await run("current-generate", process.execPath, ["node_modules/prisma/build/index.js", "generate"], { cwd: backend, env: { DATABASE_URL: ownerUrl("seminar") } });
  await run("current-build", process.execPath, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.build.json"], { cwd: backend });
  if (!profileOnly) {
    await run("baseline-generate", process.execPath, ["node_modules/prisma/build/index.js", "generate"], { cwd: baseline, env: { DATABASE_URL: ownerUrl("seminar") } });
    await run("baseline-build", process.execPath, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.build.json"], { cwd: baseline });
  }
  for (const [name, directory] of profileOnly ? [[phase, backend]] : [["baseline", baseline], [phase, backend]]) {
    const database = `seminar_load_test_${name}`;
    await run(`${name}-database`, "docker", ["exec", pgName, "createdb", "-U", "seminar_owner", database]);
    await run(`${name}-migrate`, process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { cwd: directory, env: { DATABASE_URL: ownerUrl(database) } });
    await run(`${name}-permissions`, "docker", ["exec", "-e", "DB_APP_PASSWORD", pgName, "psql", "-U", "seminar_owner", "-d", database, "-f", "/app-role.sql"], { env: { DB_APP_PASSWORD: secrets.app } });
    const fixture = resolve(privateDir, `${name}-users.json`);
    const authCacheTtlMs = phase === "phase3" || (phase === "phase2" && name === "phase2") ? "60000" : common.AUTH_CACHE_TTL_MS;
    const fixtureEnv = { ...common, LOAD_TEST_DATABASE_URL: ownerUrl(database), LOAD_TEST_FIXTURE_PATH: fixture, LOAD_TEST_BASE_URL: baseUrl, LOAD_TEST_REDIS_URL: common.REDIS_URL, LOAD_TEST_USERS: "1000", LOAD_TEST_CRITERIA: "30" };
    await run(`${name}-seed`, process.execPath, ["scripts/load-test-fixture.mjs"], { cwd: backend, env: fixtureEnv });
    serverLog = await open(resolve(privateDir, `${name}-backend.log`), "w");
    server = spawn(process.execPath, [...(profileOnly ? ["--cpu-prof", `--cpu-prof-dir=${privateDir}`, "--cpu-prof-name=phase1.cpuprofile"] : []), "dist/main.js"], { cwd: directory, env: { ...process.env, ...common, AUTH_CACHE_TTL_MS: authCacheTtlMs, DATABASE_URL: appUrl(database), PORT: String(apiPort), STORAGE_LOCAL_DIR: resolve(privateDir, `${name}-storage`), REPORT_EXPORT_DIR: resolve(privateDir, `${name}-reports`) }, stdio: ["ignore", serverLog.fd, serverLog.fd] });
    serverExit = new Promise(done => server.once("exit", done));
    if (phase === "phase3" && name === "phase3") {
      workerLog = await open(resolve(privateDir, `${name}-worker.log`), "w");
      worker = spawn(process.execPath, ["dist/worker.js"], { cwd: directory, env: { ...process.env, ...common,
        DATABASE_URL: appUrl(database), DB_POOL_MAX: "5", BACKGROUND_QUEUE_ENABLED: "true", BACKGROUND_JOBS_ENABLED: "false",
        STORAGE_LOCAL_DIR: resolve(privateDir, `${name}-storage`), REPORT_EXPORT_DIR: resolve(privateDir, `${name}-reports`) }, stdio: ["ignore", workerLog.fd, workerLog.fd] });
      workerExit = new Promise(done => worker.once("exit", done));
    }
    let healthy = false;
    for (let attempt = 0; attempt < 120; attempt++) {
      if (server.exitCode !== null) break;
      try { if ((await globalThis.fetch(`${baseUrl}/api/v1/health`, { signal: globalThis.AbortSignal.timeout(2000) })).ok) { healthy = true; break; } } catch { /* Chờ khởi động, không in dữ liệu kết nối. */ }
      await sleep(500);
    }
    assert.ok(healthy, "Backend kiểm tải chưa sẵn sàng.");
    const writeProbe = await writeQueryProbe(fixture);
    const smoke = await measure(name, 5, fixture);
    assert.equal(smoke, 0, "Smoke phải đạt trước khi tăng tải.");
    const load = await measure(name, 1000, fixture);
    const integrity = await run(`${name}-integrity`, process.execPath, ["scripts/load-test-fixture.mjs", "--verify"], { cwd: backend, env: { ...fixtureEnv, LOAD_TEST_INTEGRITY_PATH: resolve(output, `${name}-integrity.json`) }, allowFailure: true });
    result.versions[name] = { smokeExitCode: smoke, loadExitCode: load, integrityExitCode: integrity, writeProbe, authCacheTtlMs: Number(authCacheTtlMs) };
    await stopServer();
    if (profileOnly) await writeFile(resolve(output, "cpu-summary.json"), JSON.stringify(summarizeCpuProfile(JSON.parse(await readFile(resolve(privateDir, "phase1.cpuprofile"), "utf8")), root), null, 2));
  }
  result.passed = !profileOnly && result.versions[phase].loadExitCode === 0 && result.versions[phase].integrityExitCode === 0;
  if (phase === "phase2" && !profileOnly) result.passed &&= result.versions.phase2.writeProbe.queriesPerWrite < result.versions.baseline.writeProbe.queriesPerWrite;
  if (phase === "phase3") {
    const lag = async name => JSON.parse(await readFile(resolve(output, `${name}-1000-resources.json`), "utf8")).flatMap(sample => sample.metrics ?? []).flatMap(line => /^seminar_event_loop_lag_p99_seconds ([\d.e+-]+)$/.exec(line)?.[1] ?? []).map(Number);
    const oldLag = await lag("baseline"); const newLag = await lag("phase3");
    assert.ok(oldLag.length && newLag.length, "Thiếu số đo event loop");
    result.eventLoop = { baselineMaxP99Seconds: Math.max(...oldLag), workerMaxP99Seconds: Math.max(...newLag) };
    result.passed &&= result.versions.baseline.loadExitCode === 0 && result.eventLoop.workerMaxP99Seconds < result.eventLoop.baselineMaxP99Seconds;
  }
  if (!profileOnly && !result.passed) process.exitCode = 1;
} catch {
  console.error("Bài kiểm tải chưa đạt; kết quả công khai không chứa fixture hoặc credential."); process.exitCode = 1;
} finally {
  await stopServer();
  for (const name of created.reverse()) await run("container-stop", "docker", ["stop", name], { allowFailure: true });
  result.finishedAt = new Date().toISOString();
  await writeFile(resolve(output, "result.json"), JSON.stringify(result, null, 2));
}
