import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { NestFactory } from "@nestjs/core";
import type { PrismaService as PrismaType } from "../../../src/prisma/prisma.service.js";
import { totpAt } from "../../../src/common/security/totp.js";

test("production HTTP/PG: MFA bắt buộc ADMIN, OTP/recovery một lần và thu hồi phiên cũ", async () => {
  const databaseUrl = process.env.SECURITY_TEST_DATABASE_URL;
  assert.ok(databaseUrl && new URL(databaseUrl).pathname === "/security_production_test" && ["localhost", "127.0.0.1"].includes(new URL(databaseUrl).hostname), "Cần DB security_production_test local riêng");
  Object.assign(process.env, {
    NODE_ENV: "production", DATABASE_URL: databaseUrl, JWT_SECRET: randomBytes(48).toString("hex"),
    WEB_ORIGINS: "https://security.example.test", CORS_ORIGINS: "https://security.example.test", PUBLIC_APP_URL: "https://security.example.test",
    REDIS_URL: process.env.SECURITY_TEST_REDIS_URL || "redis://127.0.0.1:56379", INITIAL_ACCOUNT_PASSWORD: "test-only-private-2026",
    EMAIL_ENABLED: "false", WEB_PUSH_ENABLED: "false", ZALO_ZNS_ENABLED: "false", STORAGE_ENABLED: "false", SWAGGER_ENABLED: "false", ENABLE_DEMO_TOOLS: "false",
    REPORT_EXPORT_PROVIDER: "encrypted-local", MFA_REQUIRED_ROLES: "ADMIN", VNEID_REQUIRED_ROLES: "", MFA_ENCRYPTION_KEY: randomBytes(32).toString("base64"), STORAGE_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    SESSION_FAIL_OPEN: "false", BACKGROUND_QUEUE_ENABLED: "false", BACKGROUND_JOBS_ENABLED: "false", TZ: "UTC",
  });
  const buildRoot = "../../../dist";
  const { AppModule } = await import(`${buildRoot}/app.module.js`);
  const { PrismaService } = await import(`${buildRoot}/prisma/prisma.service.js`);
  const { AllExceptionsFilter } = await import(`${buildRoot}/common/filters/all-exceptions.filter.js`);
  const { createApiValidationPipe } = await import(`${buildRoot}/common/pipes/api-validation.pipe.js`);
  const app = await NestFactory.create(AppModule, { logger: false });
  app.useGlobalFilters(new AllExceptionsFilter()); app.useGlobalPipes(createApiValidationPipe());
  await app.listen(0, "127.0.0.1");
  const prisma = app.get<PrismaType>(PrismaService); const origin = await app.getUrl();
  const id = randomUUID(); const username = `security-${id}`; const password = `Test-password-${randomBytes(10).toString("hex")}`;
  const now = new Date();
  const request = (path: string, body?: unknown, token?: string) => fetch(`${origin}/api/v1/${path}`, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    assert.equal(app.get(ConfigService).get("NODE_ENV"), "production");
    await prisma.user.create({ data: { id, username, passwordHash: await bcrypt.hash(password, 12), fullName: "Quản trị kiểm bảo mật", role: "ADMIN", mustChangePassword: false, createdAt: now, updatedAt: now } });
    const login = await request("auth/login", { username, password }); assert.equal(login.status, 200);
    const first = await login.json() as { accessToken: string; refreshToken: string; user: { mfaEnrollmentRequired: boolean } };
    assert.equal(first.user.mfaEnrollmentRequired, true);
    const forbidden = await request("units", undefined, first.accessToken); assert.equal(forbidden.status, 403);
    assert.equal((await forbidden.json()).code, "MFA_ENROLLMENT_REQUIRED");
    assert.equal((await request("auth/mfa/setup", { password: "wrong-pass" }, first.accessToken)).status, 401);
    const setupResponse = await request("auth/mfa/setup", { password }, first.accessToken); assert.equal(setupResponse.status, 200);
    const setup = await setupResponse.json() as { secret: string; otpauthUrl: string };
    assert.match(setup.otpauthUrl, /^otpauth:\/\/totp\//);
    assert.notEqual((await prisma.userMfa.findUniqueOrThrow({ where: { userId: id } })).pendingSecret, setup.secret);
    const step = Math.floor(Date.now() / 30000);
    const enabledResponse = await request("auth/mfa/enable", { otp: totpAt(setup.secret, step) }, first.accessToken); assert.equal(enabledResponse.status, 200);
    const enabled = await enabledResponse.json() as { recoveryCodes: string[] }; assert.equal(enabled.recoveryCodes.length, 10);
    assert.equal((await request("auth/refresh", { refreshToken: first.refreshToken })).status, 401);
    assert.equal((await request("auth/me", undefined, first.accessToken)).status, 401);
    const noMfa = await request("auth/login", { username, password }); assert.equal(noMfa.status, 401); assert.equal((await noMfa.json()).code, "MFA_REQUIRED");
    assert.equal((await request("auth/login", { username, password, otp: totpAt(setup.secret, step), force: true })).status, 401);
    const recovery = enabled.recoveryCodes[0]!;
    const race = await Promise.all([request("auth/login", { username, password, otp: recovery, force: true }), request("auth/login", { username, password, otp: recovery, force: true })]);
    assert.deepEqual(race.map(response => response.status).sort(), [200, 401]);
    const winner = await race.find(response => response.status === 200)!.json() as { accessToken: string; user: { mfaEnabled: boolean; mfaEnrollmentRequired: boolean } };
    assert.equal(winner.user.mfaEnabled, true); assert.equal(winner.user.mfaEnrollmentRequired, false);
    assert.equal((await request("units", undefined, winner.accessToken)).status, 200);
    const jwt = app.get(JwtService); const claims = await jwt.verifyAsync(winner.accessToken);
    const unverified = await jwt.signAsync({ sub: id, sid: claims.sid, tokenUse: "access", ver: claims.ver, mfaVerified: false }, { expiresIn: 60 });
    const deniedProof = await request("units", undefined, unverified); assert.equal(deniedProof.status, 401); assert.equal((await deniedProof.json()).code, "MFA_REQUIRED");
    assert.equal((await request("auth/mfa/disable", { password, otp: enabled.recoveryCodes[1] }, winner.accessToken)).status, 403);
    const row = await prisma.userMfa.findUniqueOrThrow({ where: { userId: id } });
    assert.equal(row.recoveryHashes.length, 9); assert.ok(!JSON.stringify(row).includes(recovery)); assert.ok(!JSON.stringify(row).includes(setup.secret));
    const nextCode = totpAt(setup.secret, Math.max(Math.floor(Date.now() / 30000), step + 1));
    assert.equal((await request("auth/login", { username, password, otp: nextCode })).status, 409);
    const good = await request("auth/login", { username, password, otp: nextCode, force: true }); assert.equal(good.status, 200);
    assert.equal((await request("auth/login", { username, password, otp: nextCode, force: true })).status, 401);
  } finally { await app.close(); }
});
