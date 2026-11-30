import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { Buffer } from "node:buffer";
import { setTimeout as sleep } from "node:timers/promises";
import process from "node:process";
import console from "node:console";
import dotenv from "dotenv";
import bcrypt from "bcrypt";
import { ConfigService } from "@nestjs/config";
import { Redis } from "ioredis";
import { Queue } from "bullmq";
import { chromium } from "playwright";
import { PrismaService } from "../dist/prisma/prisma.service.js";
import { readReportExcel, readReportPdf, readReportWord } from "../test/integration/vc15-files.js";

// Chỉ tác động project nghiệm thu do người chạy tạo, không nhận môi trường production.
const root = fileURLToPath(new URL("../../", import.meta.url));
if (process.argv[2] === "--prepare") {
  const secret = () => randomBytes(32).toString("hex");
  const settings = { APP_HOST: "localhost", PUBLIC_APP_URL: "https://localhost:58443", RELEASE_TAG: "phase3-acceptance", RUNTIME_ENV: "test",
    POSTGRES_PASSWORD: secret(), DB_APP_PASSWORD: secret(), JWT_SECRET: secret(), INITIAL_ACCOUNT_PASSWORD: secret(), REDIS_PASSWORD: secret(),
    HTTP_BIND: "127.0.0.1:58080", HTTPS_BIND: "127.0.0.1:58443", STORAGE_ENABLED: "true", STORAGE_PROVIDER: "local",
    EMAIL_ENABLED: "true", EMAIL_PROVIDER: "smtp", SMTP_HOST: "127.0.0.1", SMTP_PORT: "1025", MAIL_FROM: "seminar@example.com",
    CREDENTIALS_ENCRYPTION_KEY: randomBytes(32).toString("base64"), SEED_ADMIN_PASSWORD: secret(), METRICS_ENABLED: "true", METRICS_TOKEN: secret(),
    REPORT_EXPORT_WAIT_MS: "30000", QUEUE_PREFIX: "phase3-acceptance", COMPOSE_PROFILES: "external-worker", BACKGROUND_WORKER_MODE: "external" };
  await mkdir(resolve(root, ".tmp"), { recursive: true });
  await writeFile(resolve(root, ".tmp/phase3-compose.env"), Object.entries(settings).map(([key, value]) => `${key}=${value}`).join("\n"), { flag: "wx", mode: 0o600 });
  console.log("Đã tạo .tmp/phase3-compose.env riêng; không ghi đè cấu hình đã tồn tại.");
  process.exit(0);
}
const [envFile = ".tmp/phase3-compose.env", overrideFile = "deploy/compose.phase3-test.yml", project = "seminar-phase3-acceptance"] = process.argv.slice(2);
assert.match(project, /^seminar-phase3-[a-z0-9-]+$/);
assert.ok(envFile && overrideFile, "Cần env-file và compose override của môi trường nghiệm thu riêng");
const env = dotenv.parse(await readFile(resolve(root, envFile)));
assert.equal(env.RUNTIME_ENV, "test");
const composeArgs = ["compose", "--env-file", resolve(root, envFile), "-p", project, "-f", "deploy/compose.yml", "-f", resolve(root, overrideFile)];
const compose = (...args) => execFileSync("docker", [...composeArgs, ...args], { cwd: root, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 * 1024 * 1024 }).trim();
const port = (service, internal) => {
  const value = compose("port", service, String(internal));
  assert.match(value, /^127\.0\.0\.1:\d+$/); return value.split(":")[1];
};
const base = `http://127.0.0.1:${port("backend", 3000)}`;
const redis = new Redis(`redis://:${env.REDIS_PASSWORD}@127.0.0.1:${port("redis", 6379)}`, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
redis.on("error", () => {});
const queues = ["period-scan", "notification-dispatch", "credential-dispatch", "maintenance", "report-export"].map(name => new Queue(name, { connection: redis, prefix: env.QUEUE_PREFIX }));
for (const queue of queues) queue.on("error", () => {});
const reports = queues.at(-1);
const db = new PrismaService(new ConfigService({ DATABASE_URL: `postgresql://seminar_owner:${env.POSTGRES_PASSWORD}@127.0.0.1:${port("postgres", 5432)}/seminar` }));
const output = resolve(root, `be/.tmp/phase3-acceptance-${Date.now()}`); await mkdir(output, { recursive: true });
const result = { startedAt: new Date().toISOString(), passed: false, steps: {}, output };
let token; let unitToken; let redisStopped = false;
const adminId = randomUUID(); const periodId = randomUUID(); const suffix = randomUUID().slice(0, 8);
const username = `phase3-admin-${suffix}`; const password = env.SEED_ADMIN_PASSWORD;
async function request(method, path, body, authorization = token) {
  return globalThis.fetch(`${base}/api/v1/${path}`, { method, headers: { "content-type": "application/json", ...(authorization && { authorization: `Bearer ${authorization}` }) },
    ...(body !== undefined && { body: JSON.stringify(body) }), signal: globalThis.AbortSignal.timeout(120000) });
}
async function json(method, path, body, status = 200, authorization = token) {
  const response = await request(method, path, body, authorization);
  assert.equal(response.status, status, `Mã HTTP tại ${path}`); return response.json();
}
async function until(read, check, milliseconds = 90000) {
  const end = Date.now() + milliseconds;
  while (Date.now() < end) { try { const value = await read(); if (check(value)) return value; } catch { /* Chờ tài nguyên phục hồi. */ } await sleep(200); }
  throw new Error("Chưa đạt điều kiện nghiệm thu trong thời hạn");
}
function passed(step, details = {}) { result.steps[step] = { passed: true, ...details }; console.log(`Phase 3 ${step}: ĐẠT`); }
const schedulerCount = async () => (await Promise.all(queues.map(queue => queue.getJobSchedulers()))).flat().length;
const waitRecord = id => until(() => db.reportExport.findUnique({ where: { id } }), Boolean, 120000);
const dto = format => ({ periodId, reportType: format === "XLSX" ? "SUMMARY_ALL_UNITS" : "UNIT_APPRAISAL_MINUTES", format });

try {
  await db.$connect(); await reports.waitUntilReady();
  const configuration = JSON.parse(compose("config", "--format", "json"));
  assert.equal(String(configuration.services.backend.environment.BACKGROUND_JOBS_ENABLED), "false");
  assert.equal(configuration.services.worker.healthcheck.disable, true);
  await until(schedulerCount, count => count === 8);
  compose("restart", "worker");
  await until(async () => compose("logs", "--no-color", "worker"), logs => (logs.match(/Đã đăng ký 8 scheduler/g) ?? []).length >= 2);
  assert.equal(await schedulerCount(), 8);
  passed("01-compose-restart", { schedulersBefore: 8, schedulersAfter: 8, workerHealthcheckDisabled: true });

  const now = new Date(); const hash = await bcrypt.hash(password, 4);
  const units = Array.from({ length: 1000 }, (_, index) => ({ id: randomUUID(), code: `P3-${suffix}-${index}`, name: `Đơn vị kiểm Phase 3 ${index}`, createdAt: now, updatedAt: now }));
  const criteria = Array.from({ length: 100 }, (_, index) => ({ id: randomUUID(), periodId, code: `C${index}`, name: `Tiêu chí kiểm ${index}`, maxScore: 1, evidenceRequired: false, sortOrder: index, createdAt: now, updatedAt: now }));
  const evaluations = units.map(unit => ({ id: randomUUID(), periodId, unitId: unit.id, status: "DRAFT", createdAt: now, updatedAt: now }));
  await db.user.create({ data: { id: adminId, username, passwordHash: hash, fullName: "Quản trị kiểm Phase 3", role: "ADMIN", mustChangePassword: false, createdAt: now, updatedAt: now } });
  const browserUsername = `phase3-ui-${suffix}`;
  await db.user.create({ data: { id: randomUUID(), username: browserUsername, passwordHash: hash, fullName: "Quản trị kiểm giao diện Phase 3", role: "ADMIN", mustChangePassword: false, createdAt: now, updatedAt: now } });
  await db.unit.createMany({ data: units });
  await db.user.create({ data: { id: randomUUID(), username: `phase3-unit-${suffix}`, passwordHash: hash, fullName: "Đơn vị kiểm Phase 3", role: "UNIT", unitId: units[0].id, mustChangePassword: false, createdAt: now, updatedAt: now } });
  await db.evaluationPeriod.create({ data: { id: periodId, year: 2090 + Math.floor(Math.random() * 100), name: "Kỳ nghiệm thu Phase 3", phase: "SETUP", maxTotalScore: 100, publishedAt: now, selfEvalStart: new Date(+now + 15000), selfEvalDeadline: new Date(+now + 3600000), createdById: adminId, createdAt: now, updatedAt: now } });
  await db.criterion.createMany({ data: criteria });
  await db.ratingThreshold.createMany({ data: [85, 65, 50, 0].map((minPercent, index) => ({ id: randomUUID(), periodId, rating: ["EXCELLENT", "GOOD", "PASS", "FAIL"][index], label: ["Xuất sắc", "Tốt", "Đạt", "Chưa đạt"][index], minPercent, minExclusive: index === 0 })) });
  await db.evaluation.createMany({ data: evaluations });
  await until(() => db.evaluationPeriod.findUnique({ where: { id: periodId } }), value => value.phase === "SELF_EVAL");
  for (let index = 0; index < evaluations.length; index += 50) await db.criterionScore.createMany({ data: evaluations.slice(index, index + 50).flatMap(evaluation => criteria.map(criterion => ({ id: randomUUID(), evaluationId: evaluation.id, criterionId: criterion.id, selfScore: 0.5, selfNote: "Minh chứng kiểm tải nội bộ", createdAt: now, updatedAt: now }))) });
  token = (await json("POST", "auth/login", { username, password }, 200, null)).accessToken;
  unitToken = (await json("POST", "auth/login", { username: `phase3-unit-${suffix}`, password }, 200, null)).accessToken;
  const opened = await until(() => db.evaluationPeriod.findUnique({ where: { id: periodId } }), value => value.phase === "SELF_EVAL");
  const notice = await until(() => db.notification.findFirst({ where: { userId: adminId, refId: periodId, type: "PERIOD_PHASE_CHANGED" } }), Boolean, 10000);
  passed("02-period-and-notifications", { phase: opened.phase, phaseDelayMs: Math.max(0, +opened.updatedAt - (+now + 15000)), notificationDelayMs: Math.max(0, +notice.createdAt - +opened.updatedAt) });

  const mailUrl = `http://127.0.0.1:${port("backend", 8025)}`;
  const email = `phase3-${suffix}@example.com`;
  const created = await json("POST", "users", { username: `phase3-credential-${suffix}`, fullName: "Người nhận kiểm credential", role: "UNIT", unitId: units[1].id, email }, 201);
  const confirmedAt = Date.now();
  await json("POST", `users/${created.id}/credential-deliveries/confirm-email`, { email });
  await until(() => globalThis.fetch(`${mailUrl}/api/v1/messages`).then(response => response.json()), value => value.messages?.some(message => message.To.some(recipient => recipient.Address === email)), 10000);
  passed("03-credential-mailpit", { deliveryDelayMs: Date.now() - confirmedAt });

  const health = []; let checking = true;
  const sampleHealth = (async () => { while (checking) { const start = Date.now(); assert.equal((await request("GET", "health")).status, 200); health.push(Date.now() - start); await sleep(100); } })();
  try {
    if (process.env.PHASE3_BROWSER === "true") {
      const browser = await chromium.launch({ headless: true, ...(process.platform === "win32" && { executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe" }) });
      const context = await browser.newContext({ ignoreHTTPSErrors: true, acceptDownloads: true, viewport: { width: 1680, height: 1100 } });
      const page = await context.newPage(); page.setDefaultTimeout(60000);
      const progress = { stage: "open-login", formats: [], failedResponses: [] }; result.browser = progress;
      page.on("response", response => {
        const path = new URL(response.url()).pathname;
        if (path.startsWith("/api/v1/") && response.status() >= 400 && progress.failedResponses.length < 20) progress.failedResponses.push({ path, status: response.status() });
      });
      try {
        await page.goto(`${env.PUBLIC_APP_URL}/login`);
        progress.stage = "login-form";
        await page.getByPlaceholder("Tên đăng nhập", { exact: true }).fill(browserUsername);
        await page.getByPlaceholder("Mật khẩu", { exact: true }).fill(password);
        await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
        progress.stage = "wait-dashboard";
        await page.waitForURL("**/admin/dashboard");
        progress.stage = "open-reports";
        await page.goto(`${env.PUBLIC_APP_URL}/admin/reports?periodId=${periodId}`);
        await page.getByRole("button", { name: "Tạo báo cáo", exact: true }).waitFor();
        for (const format of ["XLSX", "PDF", "DOCX"]) {
          progress.stage = `select-${format}`;
          if (format === "PDF") {
            // URL chọn hồ sơ là luồng FE hiện có, tránh phụ thuộc vị trí option ảo hóa.
            await page.goto(`${env.PUBLIC_APP_URL}/admin/reports?periodId=${periodId}&evaluationId=${evaluations[0].id}`);
            await page.getByRole("button", { name: "Tạo báo cáo", exact: true }).waitFor();
          } else if (format === "DOCX") {
            await page.getByRole("combobox", { name: "Định dạng", exact: true }).click();
            await page.locator(".ant-select-dropdown:visible .ant-select-item-option-content").getByText("Word", { exact: true }).click();
          }
          progress.stage = `create-${format}`;
          const [response] = await Promise.all([
            page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v1/admin/reports/exports"),
            page.getByRole("button", { name: "Tạo báo cáo", exact: true }).click(),
          ]);
          assert.equal(response.status(), 201);
          const raw = await response.json(); const metadata = raw.data ?? raw;
          progress.stage = `download-${format}`;
          const row = page.locator(`tr[data-row-key="${metadata.id}"]`); await row.waitFor();
          const [download] = await Promise.all([page.waitForEvent("download"), row.getByRole("button", { name: `Tải ${format}`, exact: true }).click()]);
          assert.equal(await download.failure(), null); const bytes = await readFile(await download.path());
          if (format === "XLSX") await readReportExcel(bytes);
          else if (format === "PDF") await readReportPdf(bytes);
          else await readReportWord(bytes);
          progress.formats.push(format);
        }
      } catch (error) {
        await page.screenshot({ path: resolve(output, "browser-failure.png"), fullPage: true, mask: [page.locator('input[type="password"]')] }).catch(() => undefined);
        throw error;
      } finally { await context.close(); await browser.close(); }
    } else for (const format of ["XLSX", "PDF", "DOCX"]) {
      const before = await db.reportExport.findMany({ where: { createdById: adminId }, select: { id: true } });
      const response = await request("POST", "admin/reports/exports", { ...dto(format), ...(format !== "XLSX" && { evaluationId: evaluations[0].id }) });
      assert.ok([201, 504].includes(response.status));
      const metadata = response.status === 201 ? await response.json() : await (async () => {
        const record = await until(() => db.reportExport.findFirst({ where: { createdById: adminId, id: { notIn: before.map(item => item.id) } } }), Boolean);
        return json("GET", `admin/reports/exports/${record.id}`);
      })();
      const download = await globalThis.fetch(`${base}${metadata.downloadUrl}`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(download.status, 200); const bytes = Buffer.from(await download.arrayBuffer()); assert.equal(bytes.length, metadata.sizeBytes);
      if (format === "XLSX") await readReportExcel(bytes);
      else if (format === "PDF") await readReportPdf(bytes);
      else await readReportWord(bytes);
    }
  } finally { checking = false; await sampleHealth; }
  passed("04-formats-and-health", { formats: ["XLSX", "PDF", "DOCX"], browser: process.env.PHASE3_BROWSER === "true", healthSamples: health.length, maxHealthMs: Math.max(...health) });

  compose("stop", "worker");
  const countBefore = await db.reportExport.count();
  const response = await request("POST", "admin/reports/exports", dto("XLSX"));
  assert.equal(response.status, 504); assert.equal((await response.json()).code, "REPORT_EXPORT_TIMEOUT");
  assert.equal(await db.reportExport.count(), countBefore);
  compose("start", "worker");
  await until(() => db.reportExport.count(), count => count === countBefore + 1);
  passed("05-timeout-and-resume", { timeoutStatus: 504, completedAfterResume: true });

  const exportId = randomUUID();
  await db.$transaction(async tx => {
    // Giữ INSERT chờ ở ranh giới COMMIT thật, tránh phụ thuộc tốc độ CPU của runner.
    await tx.$executeRaw`LOCK TABLE report_exports IN SHARE MODE`;
    const job = await reports.add("report-export", { exportId, actorId: adminId, dto: dto("XLSX") }, { jobId: exportId, attempts: 5 });
    await until(() => job.isActive(), Boolean, 10000);
    await until(() => tx.$queryRaw`SELECT count(*)::int AS pending FROM pg_locks WHERE relation = 'report_exports'::regclass AND NOT granted`, rows => rows[0].pending > 0, 20000);
    compose("kill", "worker");
    assert.equal(await tx.reportExport.findUnique({ where: { id: exportId } }), null);
  }, { timeout: 30000, maxWait: 10000 });
  compose("start", "worker"); await waitRecord(exportId);
  assert.equal(await db.reportExport.count({ where: { id: exportId } }), 1);
  assert.equal(await db.auditLog.count({ where: { entityId: exportId, action: "REPORT_EXPORTED" } }), 1);
  passed("06-kill-and-stalled-recovery", { metadataRows: 1, auditRows: 1 });

  const gracefulId = randomUUID(); const active = await reports.add("report-export", { exportId: gracefulId, actorId: adminId, dto: dto("XLSX") }, { jobId: gracefulId });
  await until(() => active.isActive(), Boolean, 10000);
  const stoppedAt = Date.now(); compose("stop", "worker");
  assert.ok(Date.now() - stoppedAt < 60000); assert.ok(await db.reportExport.findUnique({ where: { id: gracefulId } }));
  const container = compose("ps", "-aq", "worker");
  assert.notEqual(execFileSync("docker", ["inspect", "--format", "{{.State.ExitCode}}", container], { encoding: "utf8", windowsHide: true }).trim(), "137");
  passed("07-graceful-stop", { durationMs: Date.now() - stoppedAt, completed: true });

  compose("up", "-d", "--scale", "worker=2", "worker");
  await db.user.update({ where: { id: adminId }, data: { email: `phase3-notice-${suffix}@example.com` } });
  const dedupeKey = `phase3-scale-${suffix}`;
  await db.notificationOutbox.create({ data: { id: randomUUID(), dedupeKey, payload: [{ userId: adminId, type: "PHASE3_SCALE", title: "Kiểm hai worker", body: "Nội dung kiểm nội bộ", dedupeKey, channels: ["EMAIL"] }], createdAt: new Date() } });
  await until(() => db.notificationDelivery.count({ where: { notification: { dedupeKey }, status: "SENT" } }), count => count === 1, 15000);
  await sleep(5500);
  assert.equal(await db.notification.count({ where: { dedupeKey } }), 1);
  const messages = await globalThis.fetch(`${mailUrl}/api/v1/messages`).then(response => response.json());
  assert.equal(messages.messages.filter(message => message.To.some(recipient => recipient.Address === `phase3-notice-${suffix}@example.com`)).length, 1);
  passed("08-two-workers", { workers: 2, notifications: 1, emails: 1 });

  compose("stop", "redis"); redisStopped = true;
  assert.equal((await request("GET", `evaluations/${evaluations[0].id}`, undefined, unitToken)).status, 200);
  assert.equal((await request("PUT", `evaluations/${evaluations[0].id}/scores/${criteria[0].id}/self`, { selfScore: 0.25, selfNote: "Kiểm DB khi Redis ngừng" }, unitToken)).status, 200);
  const unavailable = await request("POST", "admin/reports/exports", dto("XLSX"));
  assert.equal(unavailable.status, 503); assert.equal((await unavailable.json()).code, "REPORT_QUEUE_UNAVAILABLE");
  assert.equal((await request("GET", "health")).status, 200);
  compose("start", "redis"); redisStopped = false;
  await until(() => redis.ping(), value => value === "PONG");
  await sleep(2500);
  await json("POST", "admin/reports/exports", dto("XLSX"), 201);
  passed("09-redis-outage", { readStatus: 200, writeStatus: 200, exportStatus: 503, exportAfterRecoveryStatus: 201, recovered: true });
  result.passed = true;
} catch (error) { result.failure = { type: error?.name ?? "Error" }; console.error("Nghiệm thu Phase 3 chưa đạt; xem bước cuối đã hoàn tất trong result.json"); process.exitCode = 1; }
finally {
  if (redisStopped) compose("start", "redis");
  try { compose("start", "worker"); } catch { /* Giữ lỗi gốc, không che kết quả nghiệm thu. */ }
  await Promise.all(queues.map(queue => queue.close())); redis.disconnect(); await db.$disconnect();
  result.finishedAt = new Date().toISOString(); await writeFile(resolve(output, "result.json"), JSON.stringify(result, null, 2));
  console.log(`Kết quả nghiệm thu: ${output}`);
}
