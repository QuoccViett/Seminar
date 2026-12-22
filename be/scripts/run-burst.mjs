/* global URL, fetch, setTimeout, clearTimeout, setInterval, clearInterval, console */
import { spawn, execFileSync } from "node:child_process";
import { randomUUID, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import process from "node:process";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { summarize } from "./burst-summary.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const control = new URL(process.env.LOAD_TEST_DATABASE_URL),
  redis = new URL(process.env.LOAD_TEST_REDIS_URL);
const controls = ["mixed", "review", "browse", "deadline", "exports"];
const count = Number(process.env.LOAD_TEST_USERS || 5),
  modes = process.argv[2] || "ABCD";
assert(
  process.env.NODE_ENV === "test" &&
    control.hostname === "127.0.0.1" &&
    control.pathname === "/seminar_load_test_template" &&
    redis.hostname === "127.0.0.1" &&
    redis.protocol === "redis:",
);
assert((controls.includes(modes) || /^[ABCD]+$/.test(modes)) && Number.isInteger(count) && count >= 1 && count <= 1000);
const base = "http://127.0.0.1:3297",
  out = resolve(root, "../docs/evidence/load");
fs.mkdirSync(out, { recursive: true });
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const k6 = process.env.K6_BIN || "k6";
async function run(mode) {
  const suffix = randomUUID().replaceAll("-", ""),
    dbName = "seminar_load_test_" + suffix;
  const client = new pg.Client({ connectionString: control.href.replace("/seminar_load_test_template", "/postgres") });
  await client.connect();
  try {
    await client.query("CREATE DATABASE " + dbName + " TEMPLATE seminar_load_test_template");
  } finally {
    await client.end();
  }
  const dir = resolve(root, ".tmp/burst", suffix);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = resolve(dir, "fixture.json"),
    check = resolve(dir, "check.json");
  const db = new URL(control);
  db.pathname = "/" + dbName;
  const env = {
    ...process.env,
    NODE_ENV: "test",
    PORT: "3297",
    LOOPBACK_ONLY: "true",
    JWT_SECRET: randomBytes(32).toString("hex"),
    DATABASE_URL: db.href,
    LOAD_TEST_DATABASE_URL: db.href,
    REDIS_URL: redis.href,
    QUEUE_PREFIX: "burst-" + suffix,
    WEB_ORIGINS: "http://127.0.0.1:5197",
    CORS_ORIGINS: "http://127.0.0.1:5197",
    DB_POOL_MAX: process.env.DB_POOL_MAX || "5",
    REPORT_EXPORT_CONCURRENCY: "1",
    EMAIL_ENABLED: "false",
    WEB_PUSH_ENABLED: "false",
    ZALO_ZNS_ENABLED: "false",
    STORAGE_ENABLED: "false",
    MFA_REQUIRED_ROLES: "",
    RATE_LIMIT_ENABLED: "true",
    SINGLE_SESSION_ENABLED: "true",
    SESSION_IDLE_TIMEOUT_SECONDS: "180",
    BACKGROUND_WORKER_MODE: "embedded",
    LOAD_TEST_USERS: String(count),
    LOAD_TEST_MODE: mode === "exports" ? "mixed" : mode,
    METRICS_ENABLED: "true",
    METRICS_TOKEN: randomBytes(32).toString("hex"),
    LOAD_TEST_CRITERIA: "30",
    LOAD_TEST_BASE_URL: base,
    LOAD_TEST_FIXTURE_PATH: file,
    LOAD_TEST_INTEGRITY_PATH: check,
  };
  const fixture = (...args) =>
    execFileSync(process.execPath, [resolve(root, "scripts/load-test-fixture.mjs"), ...args], { cwd: dir, env, stdio: "pipe" });
  const ready = new Map(),
    results = [],
    events = [];
  let t0, api, timer, gate, timerMetrics;
  try {
    fixture();
    const f = JSON.parse(fs.readFileSync(file));
    for (const field of ["probe", "sid", "userId", "evaluationId", "unitId"])
      assert.equal(new Set(f.units.map((u) => u[field])).size, count);
    const probes = new Set(f.units.map((u) => u.probe));
    const pre = new pg.Client({ connectionString: db.href });
    await pre.connect();
    try {
      const result = await pre.query(
        "select count(*)::int as n from evaluations e where period_id=$1 and status='DRAFT' and submitted_at is null and auto_locked_at is null and (select count(*) from criterion_scores where evaluation_id=e.id and ($2::boolean=false or self_score is not null))=30",
        [f.periodId, mode === "D"],
      );
      if (mode !== "review") assert.equal(result.rows[0].n, count);
    } finally {
      await pre.end();
    }
    const log = fs.openSync(resolve(dir, "api.log"), "w");
    api = spawn(
      process.execPath,
      [resolve(root, process.env.BURST_BASELINE === "1" ? ".tmp/nine/baseline/main.js" : "dist/main.js")],
      { cwd: dir, env: { ...env, LOAD_PROBE_RUN: f.runId }, stdio: ["ignore", log, log], windowsHide: true },
    );
    const until = Date.now() + 90000;
    while (true) {
      if (api.exitCode !== null || Date.now() > until) throw Error("API chưa sẵn sàng");
      try {
        const health = await fetch(base + "/api/v1/health");
        if (health.ok && health.headers.get("X-Test-Process") === f.runId) break;
      } catch {
        /* starting */
      }
      await delay(350);
    }
    const samples = [];
    let sampling = false;
    const sampler = setInterval(async () => {
      if (sampling) return;
      sampling = true;
      try {
        const data = await (await fetch(base + "/metrics", { headers: { Authorization: "Bearer " + env.METRICS_TOKEN } })).text();
        samples.push({
          at: Date.now(),
          metrics: data
            .split("\n")
            .filter((line) =>
              /^(seminar_(cache_requests_total|db_connections|db_query_duration_seconds_(count|sum)|session_failures_total)|nodejs_eventloop_lag_p99_seconds|process_(cpu_seconds_total|resident_memory_bytes))/.test(
                line,
              ),
            ),
        });
      } catch {
        /* API is not available */
      } finally {
        sampling = false;
      }
    }, 5000);
    timerMetrics = sampler;
    if (controls.includes(mode)) {
      const mixed = ["mixed", "exports"].includes(mode);
      const target = mode === "review" ? count - 20 : count;
      const opts = {
        TARGET_VUS: target,
        ADMIN_VUS: 20,
        SCENARIO: mode,
        REPORT_EXPORT_BURST: String(mode === "exports"),
        FIXTURE_PATH: file.replaceAll("\\", "/"),
      };
      for (const key of ["HOLD_DURATION", "RAMP_DURATION", "RAMP_DOWN_DURATION", "SPREAD_SECONDS"])
        if (process.env[key]) opts[key] = process.env[key];
      const logFile = fs.openSync(resolve(dir, "control.log"), "w");
      const child = spawn(
        k6,
        [
          "run",
          "--quiet",
          "--no-usage-report",
          "--summary-export",
          resolve(dir, "summary.json"),
          ...Object.entries(opts).flatMap(([k, v]) => ["-e", k + "=" + v]),
          resolve(root, "test/load/" + (mixed ? "workload" : "scenarios") + ".k6.js"),
        ],
        { cwd: dir, stdio: ["ignore", logFile, logFile], windowsHide: true },
      );
      const code = await new Promise((r, j) => {
        child.on("error", j);
        child.on("close", r);
      });
      const metrics = JSON.parse(fs.readFileSync(resolve(dir, "summary.json"))).metrics;
      const audit = new pg.Client({ connectionString: db.href });
      await audit.connect();
      const result = await audit.query(
        `select count(*)::int records,count(*) filter(where status='PENDING_REVIEW')::int submitted,count(*) filter(where first_reviewed_at is not null)::int reviewed,
     (select count(*)::int from criterion_scores s join evaluations e on e.id=s.evaluation_id where s.self_note like $1 and s.self_note not like $2||e.unit_id::text||':%') wrong_unit,
     (select count(*)::int from criterion_scores where self_note like $1) written from evaluations`,
        ["LOAD:" + f.runId + ":%", "LOAD:" + f.runId + ":"],
      );
      await audit.end();
      const summary = {
        runId: f.runId,
        mode,
        count,
        totalVUs: mode === "exports" ? count + 5 : count,
        pool: env.DB_POOL_MAX,
        commit,
        code,
        ...result.rows[0],
        spread: mode === "deadline" ? opts.SPREAD_SECONDS : undefined,
        hold: opts.HOLD_DURATION,
      };
      console.log(JSON.stringify(summary));
      fs.writeFileSync(resolve(out, f.runId + ".json"), JSON.stringify({ summary, metrics, samples }, null, 2));
      if (code || summary.wrong_unit || (mode === "deadline" && summary.submitted !== count)) process.exitCode = 1;
      return;
    }
    gate = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      if (req.url === "/ready" && probes.has(body) && !ready.has(body) && !t0) {
        ready.set(body, res);
        if (ready.size === count) {
          t0 = Date.now() + 1500;
          for (const reply of ready.values()) reply.end(String(t0));
        }
      } else res.writeHead(409).end();
    });
    await new Promise((r) => gate.listen(0, "127.0.0.1", 2048, r));
    timer = setTimeout(() => {
      if (!t0) {
        t0 = -1;
        for (const reply of ready.values()) reply.writeHead(408).end();
      }
    }, 85000);
    const klog = fs.openSync(resolve(dir, "k6.log"), "w");
    const child = spawn(
      k6,
      [
        "run",
        "--quiet",
        "--no-usage-report",
        "--log-format=raw",
        "-e",
        "FIXTURE_PATH=" + file.replaceAll("\\", "/"),
        "-e",
        "BARRIER=http://127.0.0.1:" + gate.address().port,
        resolve(root, "test/load/simultaneous.k6.js"),
      ],
      { cwd: dir, stdio: ["ignore", klog, klog], windowsHide: true },
    );
    const code = await new Promise((r, j) => {
      child.on("error", j);
      child.on("close", r);
    });
    await delay(1000);
    for (const line of fs.readFileSync(resolve(dir, "k6.log"), "utf8").split(/\r?\n/))
      if (line.startsWith("RESULT ")) results.push(JSON.parse(line.slice(7)));
    try {
      fixture("--verify");
    } catch {
      /* nonzero verification is a measured failure */
    }
    const integrity = fs.existsSync(check) ? JSON.parse(fs.readFileSync(check)) : null;
    for (const line of fs.readFileSync(resolve(dir, "api.log"), "utf8").split(/\r?\n/))
      if (line.startsWith("BURST ")) events.push(JSON.parse(line.slice(6)));
    const summary = {
      runId: f.runId,
      commit,
      version: process.env.BURST_BASELINE === "1" ? "before" : "after",
      mode,
      count,
      pool: env.DB_POOL_MAX,
      ready: ready.size,
      ...summarize(events, results, t0),
      valid: integrity?.valid,
      pairs: integrity?.pairs,
      verified: integrity?.passed === true,
    };
    summary.revision = process.env.BURST_LABEL ?? "local";
    summary.passed =
      summary.p95 !== null &&
      summary.p95 < { A: 3000, B: 800, C: 1500, D: 2000 }[mode] &&
      code === 0 &&
      summary.verified &&
      summary.ok === count &&
      summary.within1s === count &&
      summary.peakHttp === count &&
      !summary.duplicates &&
      !summary.unmatched &&
      results.length === count &&
      summary.skewMin >= 0;
    console.log(JSON.stringify(summary));
    const path = resolve(out, f.runId);
    fs.writeFileSync(resolve(dir, "requests.json"), JSON.stringify({ summary, events, results, samples }), { mode: 0o600 });
    fs.writeFileSync(path + ".json", JSON.stringify({ summary, samples }, null, 2));
    fs.writeFileSync(path + ".csv", Object.keys(summary).join(",") + "\n" + Object.values(summary).join(",") + "\n");
    if (!summary.passed) process.exitCode = 1;
  } finally {
    clearInterval(timerMetrics);
    clearTimeout(timer);
    gate?.close();
    gate?.closeAllConnections();
    api?.kill();
    fs.rmSync(file, { force: true });
  }
}
for (const mode of controls.includes(modes) ? [modes] : modes)
  try {
    await run(mode);
  } catch (error) {
    console.error(mode, error.code || error.name, "Lượt đo bị gián đoạn");
    process.exitCode = 1;
  }
