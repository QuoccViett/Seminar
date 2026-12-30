import "reflect-metadata";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import bcrypt from "bcrypt";
import ExcelJS from "exceljs";
import { NestFactory } from "@nestjs/core";
import { totpAt } from "../../../src/common/security/totp.js";
import type { PrismaService as PrismaServiceType } from "../../../src/prisma/prisma.service.js";

type TestBody = Record<string, unknown> & {
  id: string; accessToken: string; challengeToken: string; secret: string; recoveryCodes: string[];
};

/** HTTP/DB/SMTP thật; chỉ dùng DB riêng và Mailpit loopback, không gửi thư ra ngoài. */
test("Tạo/import/reset gửi email nền, gửi lại sau SENT và đăng nhập MFA cho phép thử lại", { timeout: 120_000 }, async () => {
  const databaseUrl = process.env.ONBOARDING_TEST_DATABASE_URL;
  assert.ok(databaseUrl && /^\/onboarding_test_[a-z0-9_]+$/.test(new URL(databaseUrl).pathname), "Cần ONBOARDING_TEST_DATABASE_URL trỏ DB onboarding_test_* riêng");
  const mailpit = process.env.ONBOARDING_MAILPIT_URL ?? "http://127.0.0.1:8038";
  assert.equal(new URL(mailpit).hostname, "127.0.0.1");
  Object.assign(process.env, {
    DATABASE_URL: databaseUrl, NODE_ENV: "test", TZ: "UTC", REDIS_URL: "",
    JWT_SECRET: randomBytes(32).toString("hex"), WEB_ORIGINS: "http://127.0.0.1:5173",
    PUBLIC_APP_URL: "http://127.0.0.1:5173", EMAIL_ENABLED: "true", EMAIL_PROVIDER: "smtp",
    SMTP_HOST: "127.0.0.1", SMTP_PORT: process.env.ONBOARDING_SMTP_PORT ?? "1038",
    SMTP_AUTH_REQUIRED: "false", SMTP_ALLOW_INSECURE_LOCAL: "true", MAIL_FROM: "onboarding@example.invalid",
    WEB_PUSH_ENABLED: "false", ZALO_ZNS_ENABLED: "false", STORAGE_ENABLED: "false",
    REPORT_EXPORT_PROVIDER: "local", CREDENTIALS_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    MFA_ENABLED: "true", MFA_REQUIRED_ROLES: "", MFA_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    BACKGROUND_QUEUE_ENABLED: "false", BACKGROUND_JOBS_ENABLED: "true",
  });
  const buildRoot = "../../../dist";
  const { AppModule } = await import(`${buildRoot}/app.module.js`);
  const { PrismaService } = await import(`${buildRoot}/prisma/prisma.service.js`);
  const { AllExceptionsFilter } = await import(`${buildRoot}/common/filters/all-exceptions.filter.js`);
  const { createApiValidationPipe } = await import(`${buildRoot}/common/pipes/api-validation.pipe.js`);
  const app = await NestFactory.create(AppModule, { logger: false });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalPipes(createApiValidationPipe());
  await app.listen(0, "127.0.0.1");
  const prisma = app.get<PrismaServiceType>(PrismaService);
  const base = `${await app.getUrl()}/api/v1`;
  const suffix = randomUUID().slice(0, 8);
  async function request(path: string, body?: unknown, token?: string, method = body === undefined ? "GET" : "POST") {
    const response = await fetch(`${base}/${path}`, { method, headers: {
      "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}),
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() as TestBody, cookie: response.headers.get("set-cookie") };
  }
  function secretFree(value: unknown) {
    assert.doesNotMatch(JSON.stringify(value), /passwordHash|temporaryPassword|ciphertext|authTag|12345678|\$2[aby]\$/);
  }
  async function waitForEmail(userId: string, deliveryId?: string) {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const row = await prisma.credentialDelivery.findFirst({ where: {
        channel: "EMAIL", dispatch: { userId }, ...(deliveryId ? { id: deliveryId } : {}),
      }, orderBy: { createdAt: "desc" } });
      if (row?.status === "SENT") return row;
      await delay(150);
    }
    assert.fail("Email chưa được timer gửi tự động tới Mailpit trong 20 giây");
  }
  async function latestMail(email: string) {
    const response = await fetch(`${mailpit}/view/latest.txt?query=${encodeURIComponent(`to:${email}`)}`);
    assert.equal(response.status, 200);
    return response.text();
  }
  try {
    const now = new Date();
    const adminId = randomUUID();
    const adminUsername = `admin-${suffix}`;
    const adminPassword = `Test-${randomBytes(16).toString("hex")}9`;
    const changedPassword = `Changed-${randomBytes(16).toString("hex")}9`;
    await prisma.user.create({ data: { id: adminId, username: adminUsername, fullName: "Quản trị kiểm thử", role: "ADMIN",
      passwordHash: await bcrypt.hash(adminPassword, 8), mustChangePassword: false, createdAt: now, updatedAt: now } });
    const adminLogin = await request("auth/login/start", { username: adminUsername, password: adminPassword });
    assert.equal(adminLogin.status, 200);
    const token = adminLogin.body.accessToken as string;
    assert.ok(token);

    const username = `account-${suffix}`;
    const email = `${username}@example.invalid`;
    const created = await request("users", { username, email, role: "ADMIN", fullName: "Người nhận kiểm thử" }, token);
    assert.equal(created.status, 201);
    secretFree(created.body);
    assert.equal(created.body.credentialEmailStatus, "QUEUED");
    const userId = created.body.id as string;
    assert.ok(await bcrypt.compare("12345678", (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).passwordHash));
    await waitForEmail(userId);
    assert.match(await latestMail(email), /Mật khẩu tạm: 12345678/);
    assert.ok((await latestMail(email)).includes(username));
    assert.ok((await latestMail(email)).includes("http://127.0.0.1:5173/login"));

    // Đã SENT/payload đã xóa vẫn gửi lại được; lần gửi mới phải có ID delivery mới.
    const originalDelivery = await prisma.credentialDelivery.findFirstOrThrow({ where: { channel: "EMAIL", dispatch: { userId } } });
    const resent = await request(`users/${userId}/credential-deliveries/confirm-email`, { email }, token);
    assert.equal(resent.status, 200);
    secretFree(resent.body);
    const resendDelivery = await prisma.credentialDelivery.findFirstOrThrow({ where: { channel: "EMAIL", dispatch: { userId } } });
    assert.notEqual(resendDelivery.id, originalDelivery.id);
    await waitForEmail(userId, resendDelivery.id);
    const beforeResetLogin = await request("auth/login/start", { username, password: "12345678" });
    assert.equal(beforeResetLogin.status, 200);
    const changed = await request("auth/change-password", { currentPassword: "12345678", newPassword: changedPassword }, beforeResetLogin.body.accessToken);
    assert.equal(changed.status, 200);
    assert.equal((await request(`users/${userId}/credential-deliveries/confirm-email`, { email }, token)).status, 422);
    const reset = await request(`users/${userId}/reset-password`, {}, token);
    assert.equal(reset.status, 200);
    secretFree(reset.body);
    assert.equal(reset.body.credentialEmailStatus, "QUEUED");
    assert.equal((await request("auth/me", undefined, changed.body.accessToken)).status, 401);
    await waitForEmail(userId);
    assert.equal((await request("auth/login/start", { username, password: "12345678", force: true })).status, 200);

    // Bản Excel chỉnh tay dùng đúng parser thật: xem trước không tạo, confirm mới tạo và gửi nền.
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Tài khoản");
    sheet.addRow(["unitCode", "unitName", "unitType", "username", "fullName", "email", "phone"]);
    const importedUsername = `import-${suffix}`;
    sheet.addRow([`UNIT-${suffix}`, "Đơn vị kiểm thử Excel", "PHONG_NGHIEP_VU", importedUsername, "Người nhận Excel", `${importedUsername}@example.invalid`, "0900123456"]);
    const form = new FormData();
    form.append("file", new Blob([Buffer.from(await workbook.xlsx.writeBuffer())]), "accounts.xlsx");
    const previewResponse = await fetch(`${base}/users/import/preview`, { method: "POST", headers: { authorization: `Bearer ${token}`, "Idempotency-Key": randomUUID() }, body: form });
    assert.equal(previewResponse.status, 201);
    const preview = await previewResponse.json() as { importId: string; rows: Array<{ errors: unknown[] }> };
    assert.equal(preview.rows[0]?.errors.length, 0);
    assert.equal(await prisma.user.count({ where: { username: importedUsername } }), 0);
    const imported = await request(`users/import/${preview.importId}/confirm`, {}, token);
    assert.equal(imported.status, 200);
    secretFree(imported.body);
    assert.equal(imported.body.createdCount, 1);
    const importedUser = await prisma.user.findUniqueOrThrow({ where: { username: importedUsername } });
    assert.ok(await bcrypt.compare("12345678", importedUser.passwordHash));
    await waitForEmail(importedUser.id);

    // Sai mật khẩu/mã ở cài đặt không thu hồi access token; sai OTP login giữ challenge để thử lại.
    const badSetup = await request("auth/mfa/setup", { password: "wrong-password" }, token);
    assert.equal(badSetup.status, 401);
    assert.equal((await request("auth/me", undefined, token)).status, 200);
    const setup = await request("auth/mfa/setup", { password: adminPassword }, token);
    assert.equal(setup.status, 200);
    const secret = setup.body.secret as string;
    const invalidOtp = ["000000", "111111", "222222", "333333"].find(code => ![-1, 0, 1].some(offset => code === totpAt(secret, Math.floor(Date.now() / 30000) + offset)))!;
    assert.equal((await request("auth/mfa/enable", { otp: invalidOtp }, token)).status, 401);
    assert.equal((await request("auth/me", undefined, token)).status, 200);
    const enabled = await request("auth/mfa/enable", { otp: totpAt(secret, Math.floor(Date.now() / 30000)) }, token);
    assert.equal(enabled.status, 200);
    const codes = enabled.body.recoveryCodes as string[];
    const start = await request("auth/login/start", { username: adminUsername, password: adminPassword });
    assert.equal(start.status, 200);
    assert.equal(start.body.mfaRequired, true);
    assert.equal(start.body.accessToken, undefined);
    assert.equal(start.cookie, null);
    const challengeToken = start.body.challengeToken;
    const rejected = await request("auth/login/verify", { challengeToken, otp: invalidOtp });
    assert.equal(rejected.status, 401);
    assert.equal(rejected.body.code, "MFA_INVALID");
    const verified = await request("auth/login/verify", { challengeToken, otp: codes[0] });
    assert.equal(verified.status, 200);
    assert.ok(verified.body.accessToken);
    assert.equal((await request("auth/login/verify", { challengeToken, otp: codes[1] })).status, 401);
    const next = await request("auth/login/start", { username: adminUsername, password: adminPassword });
    assert.equal((await request("auth/login/cancel", { challengeToken: next.body.challengeToken })).status, 200);
    assert.equal((await request("auth/login/verify", { challengeToken: next.body.challengeToken, otp: codes[1] })).status, 401);
  } finally { await app.close(); }
});
