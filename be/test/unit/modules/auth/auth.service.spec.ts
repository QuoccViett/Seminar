import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import bcrypt from "bcryptjs";
import { MemorySessionStore } from "../../../../src/common/session/session.service.js";
import { AuthService } from "../../../../src/modules/auth/auth.service.js";
import { LoginChallengeService } from "../../../../src/modules/auth/login-challenge.service.js";
import { MfaService } from "../../../../src/modules/auth/mfa.service.js";
import { sealData } from "../../../../src/common/security/sealed-data.js";
import { newTotpSecret, totpAt } from "../../../../src/common/security/totp.js";

type Row = Record<string, unknown>;
type Overrides = {
  prisma?: Record<string, unknown>;
  jwtService?: Record<string, unknown>;
  sessions?: Record<string, unknown>;
  mfa?: Record<string, unknown>;
  challenges?: LoginChallengeService;
};
type HttpError = { getStatus(): number; getResponse(): { code?: string } };

// Ép lỗi bắt được trong assert.rejects về dạng HttpException để đọc status và code.
const http = (error: unknown): HttpError => error as HttpError;

async function makeService(overrides: Overrides = {}) {
  const passwordHash = await bcrypt.hash("correct-password", 4);
  const user = {
    id: "11111111-1111-4111-8111-111111111111",
    username: "admin",
    passwordHash,
    fullName: "Admin",
    role: "ADMIN",
    unitId: null,
    isActive: true,
    mustChangePassword: false,
    credentialVersion: 0,
    unit: null,
  };
  const createdRefreshTokens: Row[] = [];
  const revokedTokens: Row[] = [];
  const updatedUsers: Row[] = [];
  const prisma = {
    user: {
      findUnique: async () => user,
    },
    refreshToken: {
      create: async ({ data }: { data: Row }) => createdRefreshTokens.push(data),
    },
    $transaction: async (callback: (tx: unknown) => unknown) =>
      callback({
        $executeRaw: async () => 1,
        refreshToken: {
          create: async ({ data }: { data: Row }) => createdRefreshTokens.push(data),
          updateMany: async (args: Row) => { revokedTokens.push(args); return { count: 1 }; },
        },
        user: {
          findUnique: async () => user,
          updateMany: async ({ data }: { data: Row }) => { updatedUsers.push(data); return { count: 1 }; },
        },
      }),
    ...overrides.prisma,
  };
  const jwtService = {
    signAsync: async (payload: unknown, options: unknown) =>
      JSON.stringify({ payload, options, signed: true }),
    ...overrides.jwtService,
  };

  return {
    service: new AuthService(prisma as never, jwtService as never, undefined, undefined, undefined, overrides.sessions as never, undefined, overrides.mfa as never, overrides.challenges),
    user,
    createdRefreshTokens,
    revokedTokens,
    updatedUsers,
  };
}

function mfaForLogin() {
  return {
    status: async () => ({ mfaEnabled: true }),
    verifyLogin: async (_user: unknown, otp: unknown, claim: () => Promise<void>) => {
      if (!otp) throw new UnauthorizedException({ code: "MFA_REQUIRED", message: "Nhập mã xác thực." });
      if (otp !== "654321") throw new UnauthorizedException({ code: "MFA_INVALID", message: "Mã xác thực không hợp lệ." });
      await claim();
    },
  };
}

test("đăng nhập hai bước không cấp phiên trước OTP; mã sai được thử lại và challenge chỉ dùng một lần", async () => {
  const challenges = new LoginChallengeService();
  let claimed = 0;
  const { service, createdRefreshTokens } = await makeService({ challenges, mfa: mfaForLogin(), sessions: { check: async () => ({}), claim: async () => { claimed++; return true; }, touch: async () => true, release: async () => true } });
  const first = await service.startLogin({ username: "admin", password: "correct-password" });
  assert.ok("mfaRequired" in first);
  assert.equal("accessToken" in first, false);
  assert.equal("refreshToken" in first, false);
  assert.equal("user" in first, false);
  assert.equal(claimed, 0);
  assert.equal(createdRefreshTokens.length, 0);
  await assert.rejects(service.verifyLoginMfa({ challengeToken: first.challengeToken, otp: "111111" }), (error: unknown) => http(error).getResponse().code === "MFA_INVALID");
  assert.equal(createdRefreshTokens.length, 0);
  const pair = await service.verifyLoginMfa({ challengeToken: first.challengeToken, otp: "654321" });
  assert.ok(pair.accessToken);
  assert.equal(claimed, 1);
  assert.equal(createdRefreshTokens.length, 1);
  await assert.rejects(service.verifyLoginMfa({ challengeToken: first.challengeToken, otp: "654321", force: true }), (error: unknown) => http(error).getResponse().code === "MFA_CHALLENGE_EXPIRED");
});

test("mật khẩu sai không tạo challenge; đổi phiên bản mật khẩu vô hiệu challenge đã phát", async () => {
  const challenges = new LoginChallengeService();
  const { service, user, createdRefreshTokens } = await makeService({ challenges, mfa: mfaForLogin() });
  await assert.rejects(service.startLogin({ username: "admin", password: "wrong-password" }), (error: unknown) => http(error).getResponse().code === "INVALID_CREDENTIALS");
  const first = await service.startLogin({ username: "admin", password: "correct-password" });
  assert.ok("mfaRequired" in first);
  user.credentialVersion++;
  await assert.rejects(service.verifyLoginMfa({ challengeToken: first.challengeToken, otp: "654321" }), (error: unknown) => http(error).getResponse().code === "MFA_CHALLENGE_EXPIRED");
  assert.equal(createdRefreshTokens.length, 0);
});

test("trùng phiên tự thay sau MFA hợp lệ trong một lần gửi OTP và challenge chỉ dùng một lần", async () => {
  let claimed = false;
  const challenges = new LoginChallengeService();
  const { service } = await makeService({ challenges, mfa: mfaForLogin(), sessions: { check: async () => ({}), claim: async (_id: string, _sid: string, force: boolean) => { claimed = force; return force; }, touch: async () => true, release: async () => true } });
  const first = await service.startLogin({ username: "admin", password: "correct-password" });
  assert.ok("mfaRequired" in first);
  assert.equal(claimed, false);
  const pair = await service.verifyLoginMfa({ challengeToken: first.challengeToken, otp: "654321" });
  assert.ok(pair.accessToken);
  assert.equal(claimed, true);
  await assert.rejects(service.verifyLoginMfa({ challengeToken: first.challengeToken, otp: "654321" }), (error: unknown) => http(error).getResponse().code === "MFA_CHALLENGE_EXPIRED");
});

test("sai mật khẩu, sai OTP hoặc hủy MFA giữ nguyên phiên cũ; MFA hợp lệ mới thay SID", async () => {
  const store = new MemorySessionStore();
  const sessions = { check: async () => ({}), claim: (id: string, sid: string, force: boolean) => store.claim(id, sid, 60000, force), touch: (id: string, sid: string) => store.touch(id, sid, 60000), release: (id: string, sid: string) => store.release(id, sid) };
  const { service, user, createdRefreshTokens } = await makeService({ sessions, challenges: new LoginChallengeService(), mfa: mfaForLogin() });
  await sessions.claim(user.id, "old-session", false);
  await assert.rejects(service.startLogin({ username: "admin", password: "wrong" }));
  assert.equal(await sessions.touch(user.id, "old-session"), true);
  const first = await service.startLogin({ username: "admin", password: "correct-password" });
  assert.ok("mfaRequired" in first);
  await assert.rejects(service.verifyLoginMfa({ challengeToken: first.challengeToken, otp: "111111" }));
  assert.equal(await sessions.touch(user.id, "old-session"), true);
  await service.cancelLoginMfa({ challengeToken: first.challengeToken });
  await assert.rejects(service.verifyLoginMfa({ challengeToken: first.challengeToken, otp: "654321" }));
  assert.equal(await sessions.touch(user.id, "old-session"), true);
  assert.equal(createdRefreshTokens.length, 0);
  const second = await service.startLogin({ username: "admin", password: "correct-password" });
  assert.ok("mfaRequired" in second);
  const pair = await service.verifyLoginMfa({ challengeToken: second.challengeToken, otp: "654321" });
  assert.equal(await sessions.touch(user.id, "old-session"), false);
  assert.equal(await sessions.touch(user.id, JSON.parse(pair.accessToken).payload.sid), true);
});

test("đăng nhập trình duyệt tự thay phiên không MFA cho cả ADMIN và UNIT", async () => {
  for (const role of ["ADMIN", "UNIT"]) {
    const claimed: boolean[] = [];
    const { service, user, revokedTokens } = await makeService({ sessions: { check: async () => ({}), claim: async (_id: string, _sid: string, force: boolean) => { claimed.push(force); return force; }, touch: async () => true, release: async () => true } });
    user.role = role;
    if (role === "UNIT") { user.unitId = "unit" as never; user.unit = { isActive: true } as never; }
    const pair = await service.startLogin({ username: "admin", password: "correct-password" });
    assert.ok("accessToken" in pair);
    assert.deepEqual(claimed, [false, true]);
    assert.deepEqual(revokedTokens[0]?.where, { userId: user.id, revokedAt: null });
  }
});

test("MfaService thật tiêu thụ OTP hoặc mã khôi phục đúng một lần khi tự thay phiên", async () => {
  for (const method of ["otp", "recovery"]) {
    const userId = "11111111-1111-4111-8111-111111111111";
    const secret = newTotpSecret();
    const key = Buffer.alloc(32, 7).toString("base64");
    const recovery = "recovery-code-for-test";
    const row = { userId, enabledAt: new Date(), secretCiphertext: sealData(Buffer.from(secret), key, `mfa:${userId}`).toString("base64"), lastUsedStep: -1, recoveryHashes: [createHash("sha256").update(`${userId}:${recovery}`).digest("hex")] };
    let consumed = 0;
    const userMfa = { findUnique: async () => row, update: async ({ data }: { data: { lastUsedStep?: number; recoveryHashes?: { set: string[] } } }) => {
      consumed++;
      if (data.lastUsedStep !== undefined) row.lastUsedStep = data.lastUsedStep;
      if (data.recoveryHashes) row.recoveryHashes = data.recoveryHashes.set;
      return row;
    } };
    const database = { userMfa, $transaction: async (action: (tx: unknown) => unknown) => action({ $executeRaw: async () => 1, user: { findUniqueOrThrow: async () => ({ credentialVersion: 0 }) }, userMfa }) };
    const store = new MemorySessionStore();
    const sessions = { check: async () => ({}), claim: (id: string, sid: string, force: boolean) => store.claim(id, sid, 60000, force), touch: (id: string, sid: string) => store.touch(id, sid, 60000), release: (id: string, sid: string) => store.release(id, sid) };
    const mfa = new MfaService(database as never, new ConfigService({ MFA_ENABLED: true, MFA_ENCRYPTION_KEY: key }), { record: async () => {} } as never, {} as never, sessions as never);
    const { service } = await makeService({ sessions, challenges: new LoginChallengeService(), mfa: mfa as never });
    await sessions.claim(userId, "old", false);
    const first = await service.startLogin({ username: "admin", password: "correct-password" });
    assert.ok("mfaRequired" in first);
    assert.equal(await sessions.touch(userId, "old"), true);
    const otp = method === "otp" ? totpAt(secret, Math.floor(Date.now() / 30000)) : recovery;
    const pair = await service.verifyLoginMfa({ challengeToken: first.challengeToken, otp });
    assert.ok(pair.accessToken);
    assert.equal(consumed, 1);
    assert.equal(await sessions.touch(userId, "old"), false);
    const sid = JSON.parse(pair.accessToken).payload.sid;
    const next = await service.startLogin({ username: "admin", password: "correct-password" });
    assert.ok("mfaRequired" in next);
    await assert.rejects(service.verifyLoginMfa({ challengeToken: next.challengeToken, otp }), (error: unknown) => http(error).getResponse().code === "MFA_INVALID");
    assert.equal(consumed, 1);
    assert.equal(await sessions.touch(userId, sid), true);
  }
});

test("hai yêu cầu tự thay phiên cùng challenge chỉ cấp một SID và không đẩy phiên thắng ra ngoài", async () => {
  const store = new MemorySessionStore();
  const sessions = { check: async () => ({}), claim: (id: string, sid: string, force: boolean) => store.claim(id, sid, 5000, force), touch: (id: string, sid: string) => store.touch(id, sid, 5000), release: (id: string, sid: string) => store.release(id, sid) };
  const mfa = mfaForLogin();
  mfa.verifyLogin = async (_user: unknown, otp: unknown, claim: () => Promise<void>) => {
    if (!otp) throw new UnauthorizedException({ code: "MFA_REQUIRED" });
    await claim();
  };
  const { service, user } = await makeService({ challenges: new LoginChallengeService(), mfa, sessions });
  await store.claim(user.id, "old-session", 5000, false);
  const first = await service.startLogin({ username: "admin", password: "correct-password" });
  assert.ok("mfaRequired" in first);
  const race = await Promise.allSettled([
    service.verifyLoginMfa({ challengeToken: first.challengeToken, otp: "123456" }),
    service.verifyLoginMfa({ challengeToken: first.challengeToken, otp: "654321" }),
  ]);
  assert.equal(race.filter(value => value.status === "fulfilled").length, 1);
  const winner = race.find(value => value.status === "fulfilled");
  assert.ok(winner?.status === "fulfilled");
  const sid = JSON.parse(winner.value.accessToken).payload.sid;
  assert.equal(await store.touch(user.id, sid, 1000), true);
});

test("login returns safe user data and stores only a hash of the refresh token", async () => {
  const { service, user, createdRefreshTokens, updatedUsers } =
    await makeService();

  const result = await service.login({
    username: " admin ",
    password: "correct-password",
  });

  assert.equal(result.user.id, user.id);
  assert.equal(result.user.mustChangePassword, false);
  assert.equal("passwordHash" in result.user, false);
  assert.equal(result.tokenType, "Bearer");
  assert.equal(result.expiresIn, 900);
  assert.equal(createdRefreshTokens.length, 1);
  assert.equal(
    createdRefreshTokens[0]?.tokenHash,
    createHash("sha256").update(result.refreshToken).digest("hex"),
  );
  assert.equal(String(createdRefreshTokens[0]?.tokenHash).includes(result.refreshToken), false);
  assert.equal(updatedUsers.length, 1);
});

test("login rejects invalid credentials without creating a session", async () => {
  const { service, createdRefreshTokens } = await makeService();

  await assert.rejects(
    service.login({ username: "admin", password: "wrong-password" }),
    (error: unknown) => http(error).getStatus() === 401 &&
      http(error).getResponse().code === "INVALID_CREDENTIALS",
  );
  assert.equal(createdRefreshTokens.length, 0);
});

test("login rejects missing fields before querying users", async () => {
  let lookupCount = 0;
  const { service } = await makeService({
    prisma: {
      user: {
        findUnique: async () => {
          lookupCount += 1;
          return null;
        },
      },
    },
  });

  await assert.rejects(
    service.login({ username: "", password: "password" }),
    (error: unknown) => http(error).getStatus() === 400 &&
      http(error).getResponse().code === "VALIDATION_ERROR",
  );
  assert.equal(lookupCount, 0);
});

test("login rejects inactive accounts", async () => {
  const { service } = await makeService({
    prisma: {
      user: {
        findUnique: async () => ({
          id: "11111111-1111-4111-8111-111111111111",
          username: "admin",
          passwordHash: await bcrypt.hash("correct-password", 4),
          fullName: "Admin",
          role: "ADMIN",
          unitId: null,
          isActive: false,
          mustChangePassword: true,
          unit: null,
        }),
      },
    },
  });

  await assert.rejects(
    service.login({ username: "admin", password: "correct-password" }),
    (error: unknown) => http(error).getStatus() === 401 &&
      http(error).getResponse().code === "INVALID_CREDENTIALS",
  );
});

test("refresh rejects a missing refresh token", async () => {
  const { service } = await makeService();

  await assert.rejects(
    service.refresh({ refreshToken: "" }),
    (error: unknown) =>
      http(error).getStatus() === 400 &&
      http(error).getResponse().code === "VALIDATION_ERROR",
  );
});

test("refresh rejects an unknown refresh token", async () => {
  const { service } = await makeService({
    prisma: {
      refreshToken: {
        findUnique: async () => null,
      },
    },
  });

  await assert.rejects(
    service.refresh({ refreshToken: "unknown-token" }),
    (error: unknown) =>
      http(error).getStatus() === 401 &&
      http(error).getResponse().code === "INVALID_REFRESH_TOKEN",
  );
});

test("logout succeeds when the refresh token is already unknown or revoked", async () => {
  let updateManyCalled = false;

  const { service } = await makeService({
    prisma: {
      refreshToken: {
        findUnique: async () => null,
        updateMany: async () => {
          updateManyCalled = true;
          return { count: 0 };
        },
      },
    },
  });

  const result = await service.logout({
    refreshToken: "already-revoked-token",
  });

  assert.deepEqual(result, { success: true });
  assert.equal(updateManyCalled, true);
});

test("change password rejects a new password shorter than eight characters", async () => {
  const { service } = await makeService();

  await assert.rejects(
    service.changePassword(
      {
        id: "11111111-1111-4111-8111-111111111111",
        role: "ADMIN",
        unitId: null,
        sid: "test-sid",
      },
      {
        currentPassword: "correct-password",
        newPassword: "short",
      },
    ),
    (error: unknown) =>
      http(error).getStatus() === 400 &&
      http(error).getResponse().code === "VALIDATION_ERROR",
  );
});

test("refresh rotates the token: revokes the old one and stores only the new hash", async () => {
  const oldToken = "old-refresh-token";
  const revokedIds: unknown[] = [];
  const { service, user, createdRefreshTokens } = await makeService({
    prisma: {
      refreshToken: {
        findUnique: async () => ({
          id: "22222222-2222-4222-8222-222222222222",
          userId: "11111111-1111-4111-8111-111111111111",
          sessionId: "22222222-2222-4222-8222-222222222222",
          expiresAt: new Date(Date.now() + 60_000),
          revokedAt: null,
        }),
      },
      $transaction: async (callback: (tx: unknown) => unknown) => {
        const created: Row[] = [];
        const result = await callback({
          $executeRaw: async () => 1,
          user: { findUnique: async () => user },
          refreshToken: {
            updateMany: async ({ where }: { where: Row }) => {
              revokedIds.push(where.id);
              return { count: 1 };
            },
            create: async ({ data }: { data: Row }) => created.push(data),
          },
        });
        createdRefreshTokens.push(...created);
        return result;
      },
    },
  });

  const result = await service.refresh({ refreshToken: oldToken });

  assert.equal(result.user.id, user.id);
  assert.notEqual(result.refreshToken, oldToken);
  assert.equal(revokedIds.length, 1);
  assert.equal(createdRefreshTokens.length, 1);
  assert.equal(
    createdRefreshTokens[0]?.tokenHash,
    createHash("sha256").update(result.refreshToken).digest("hex"),
  );
});

test("refresh rejects an already revoked refresh token", async () => {
  const { service } = await makeService({
    prisma: {
      refreshToken: {
        findUnique: async () => ({
          id: "22222222-2222-4222-8222-222222222222",
          userId: "11111111-1111-4111-8111-111111111111",
          sessionId: "22222222-2222-4222-8222-222222222222",
          expiresAt: new Date(Date.now() + 60_000),
          revokedAt: new Date(),
        }),
        updateMany: async () => ({ count: 1 }),
      },
    },
  });

  await assert.rejects(
    service.refresh({ refreshToken: "revoked-token" }),
    (error: unknown) =>
      http(error).getStatus() === 401 &&
      http(error).getResponse().code === "INVALID_REFRESH_TOKEN",
  );
});

test("refresh khôi phục phiên bắt buộc đổi mật khẩu sau khi tải lại trang", async () => {
  const { service, user } = await makeService({ prisma: { refreshToken: {
    findUnique: async () => ({ id: "refresh-id", userId: "user-id", sessionId: "session-id", expiresAt: new Date(Date.now() + 60000), revokedAt: null }),
  } } });
  user.mustChangePassword = true;
  const result = await service.refresh({ refreshToken: "test-refresh" });
  assert.equal(result.user.mustChangePassword, true);
  assert.ok(result.accessToken);
});

test("change password rejects a wrong current password with 400", async () => {
  const { service } = await makeService();

  await assert.rejects(
    service.changePassword(
      { id: "11111111-1111-4111-8111-111111111111", role: "ADMIN", unitId: null, sid: "test-sid" },
      { currentPassword: "wrong-password", newPassword: "new-password-123" },
    ),
    (error: unknown) =>
      http(error).getStatus() === 400 &&
      http(error).getResponse().code === "VALIDATION_ERROR",
  );
});

test("change password updates the hash, clears mustChangePassword and revokes refresh tokens", async () => {
  const userUpdates: Row[] = [];
  const revokeCalls: unknown[] = [];
  const { service } = await makeService({
    prisma: {
      $transaction: async (callback: (tx: unknown) => unknown) =>
        callback({
          user: { updateMany: async ({ data }: { data: Row }) => { userUpdates.push(data); return { count: 1 }; } },
          refreshToken: {
            create: async () => ({}),
            updateMany: async (args: unknown) => {
              revokeCalls.push(args);
              return { count: 1 };
            },
          },
        }),
    },
  });

  const result = await service.changePassword(
    { id: "11111111-1111-4111-8111-111111111111", role: "ADMIN", unitId: null, sid: "test-sid" },
    { currentPassword: "correct-password", newPassword: "new-password-123" },
  );

  assert.equal(userUpdates.length, 1);
  assert.equal(userUpdates[0]?.mustChangePassword, false);
  assert.equal(await bcrypt.compare("new-password-123", String(userUpdates[0]?.passwordHash)), true);
  assert.equal(revokeCalls.length, 1);
  assert.equal("passwordHash" in result, false);
});

test("getMe returns the profile with its unit and no secrets", async () => {
  const unitUser = {
    id: "33333333-3333-4333-8333-333333333333",
    username: "coso01",
    fullName: "Cơ sở 01",
    role: "UNIT",
    unitId: "44444444-4444-4444-8444-444444444444",
    isActive: true,
    mustChangePassword: false,
    unit: {
      id: "44444444-4444-4444-8444-444444444444",
      code: "COSO-01",
      name: "Cơ sở Đoàn 01",
      unitType: null,
      isActive: true,
    },
  };
  const { service } = await makeService({
    prisma: { user: { findUnique: async () => unitUser } },
  });

  const me = await service.getMe(unitUser.id);

  assert.equal(me.unit?.code, "COSO-01");
  assert.equal("isActive" in (me.unit ?? {}), false);
  assert.equal("passwordHash" in me, false);
});

test("login rejects a UNIT account whose unit is deactivated", async () => {
  const passwordHash = await bcrypt.hash("correct-password", 4);
  const { service, createdRefreshTokens } = await makeService({
    prisma: {
      user: {
        findUnique: async () => ({
          id: "55555555-5555-4555-8555-555555555555",
          username: "coso01",
          passwordHash,
          fullName: "Cơ sở 01",
          role: "UNIT",
          unitId: "66666666-6666-4666-8666-666666666666",
          isActive: true,
          mustChangePassword: false,
          unit: { isActive: false },
        }),
      },
    },
  });

  await assert.rejects(
    service.login({ username: "coso01", password: "correct-password" }),
    (error: unknown) => http(error).getStatus() === 401 &&
      http(error).getResponse().code === "INVALID_CREDENTIALS",
  );
  assert.equal(createdRefreshTokens.length, 0);
});

test("login returns the same 401 for an unknown username", async () => {
  const { service } = await makeService({
    prisma: { user: { findUnique: async () => null } },
  });

  await assert.rejects(
    service.login({ username: "ghost", password: "whatever-123" }),
    (error: unknown) => http(error).getStatus() === 401 &&
      http(error).getResponse().code === "INVALID_CREDENTIALS",
  );
});

test("change password rejects a new password equal to the current one", async () => {
  const { service } = await makeService();

  await assert.rejects(
    service.changePassword(
      { id: "11111111-1111-4111-8111-111111111111", role: "ADMIN", unitId: null, sid: "test-sid" },
      { currentPassword: "same-password-1", newPassword: "same-password-1" },
    ),
    (error: unknown) =>
      http(error).getStatus() === 400 &&
      http(error).getResponse().code === "VALIDATION_ERROR",
  );
});

test("change password rejects a new password longer than 72 characters", async () => {
  const { service } = await makeService();

  await assert.rejects(
    service.changePassword(
      { id: "11111111-1111-4111-8111-111111111111", role: "ADMIN", unitId: null, sid: "test-sid" },
      { currentPassword: "correct-password", newPassword: "a".repeat(73) },
    ),
    (error: unknown) => http(error).getStatus() === 400,
  );
});
/** Yêu cầu dùng lại refresh token phải thu hồi phiên đang hoạt động trước khi báo lỗi
 * Bộ nhớ giả ghi nhận điều kiện cập nhật để kiểm tra tác dụng phụ không bị bỏ qua
 */
test("dùng lại refresh token thu hồi các token cùng phiên", async () => {
  const updates: Row[] = [];
  const { service } = await makeService({ prisma: { refreshToken: {
    findUnique: async () => ({ id: "token-cu", userId: "11111111-1111-4111-8111-111111111111", sessionId: "22222222-2222-4222-8222-222222222222", expiresAt: new Date(Date.now() + 60000), revokedAt: new Date() }),
    updateMany: async ({ where }: { where: Row }) => { updates.push(where); return { count: 1 }; },
  } } });
  await assert.rejects(service.refresh({ refreshToken: "da-dung" }), (error: unknown) => http(error).getResponse().code === "INVALID_REFRESH_TOKEN");
  assert.equal(updates[0]?.userId, "11111111-1111-4111-8111-111111111111");
  assert.equal(updates[0]?.revokedAt, null);
  assert.equal(updates[0]?.sessionId, "22222222-2222-4222-8222-222222222222");
});

/** Mật khẩu Unicode có thể ít ký tự nhưng vượt giới hạn byte của bcrypt
 * Kiểm tra nhánh từ chối trước khi ghi dữ liệu để tránh hai chuỗi có cùng phần đầu 72 byte
 */
test("từ chối mật khẩu mới vượt 72 byte UTF-8", async () => {
  const { service } = await makeService();
  await assert.rejects(service.changePassword(
    { id: "11111111-1111-4111-8111-111111111111", role: "ADMIN", unitId: null, sid: "test-sid" },
    { currentPassword: "correct-password", newPassword: "ấ".repeat(25) + "1a" },
  ), (error: unknown) => http(error).getResponse().code === "VALIDATION_ERROR");
});


test("đăng nhập chỉ báo phiên khác sau mật khẩu đúng; force thay sid và thu hồi token", async () => {
  const store = new MemorySessionStore();
  const sessions = { check: async () => ({}), claim: (id: string, sid: string, force: boolean) => store.claim(id, sid, 5000, force), touch: (id: string, sid: string) => store.touch(id, sid, 5000), release: (id: string, sid: string) => store.release(id, sid) };
  let revocations = 0;
  const { service, createdRefreshTokens, user } = await makeService({ sessions, prisma: { $transaction: async (callback: (tx: unknown) => unknown) => callback({ user: { updateMany: async () => ({ count: 1 }) }, refreshToken: { create: async ({ data }: { data: Row }) => createdRefreshTokens.push(data), updateMany: async () => { revocations++; return { count: 1 }; } } }) } });
  const first = await service.login({ username: "admin", password: "correct-password" });
  const sid = String(createdRefreshTokens[0].sessionId);
  assert.equal(JSON.parse(first.accessToken).payload.sid, sid);
  await assert.rejects(service.login({ username: "admin", password: "wrong-password" }), (error: unknown) => http(error).getResponse().code === "INVALID_CREDENTIALS");
  await assert.rejects(service.login({ username: "admin", password: "correct-password" }), (error: unknown) => http(error).getResponse().code === "SESSION_ACTIVE_ELSEWHERE");
  await assert.rejects(service.login({ username: "admin", password: "correct-password", force: "true" }), (error: unknown) => http(error).getStatus() === 400);
  await service.login({ username: "admin", password: "correct-password", force: true });
  assert.equal(revocations, 1);
  assert.notEqual(createdRefreshTokens[1].sessionId, sid);
  assert.equal(await store.touch(user.id, sid, 1000), false);
});

test("lỗi ký token giải phóng khóa đăng nhập", async () => {
  const store = new MemorySessionStore();
  const sessions = { check: async () => ({}), claim: (id: string, sid: string, force: boolean) => store.claim(id, sid, 5000, force), touch: (id: string, sid: string) => store.touch(id, sid, 5000), release: (id: string, sid: string) => store.release(id, sid) };
  const { service, user } = await makeService({ sessions, jwtService: { signAsync: async () => { throw new Error("sign"); } } });
  await assert.rejects(service.login({ username: "admin", password: "correct-password" }));
  assert.equal(await store.claim(user.id, "next", 1000, false), true);
});


test("refresh cũ thiếu sessionId bị từ chối", async () => {
  const { service } = await makeService({ prisma: { refreshToken: { findUnique: async () => ({ id: "old", userId: "user", sessionId: null, expiresAt: new Date(Date.now() + 10000), revokedAt: null }) } } });
  await assert.rejects(service.refresh({ refreshToken: "old" }), (error: unknown) => http(error).getResponse().code === "INVALID_REFRESH_TOKEN");
});

test("refresh không hồi sinh khóa hết hạn và từ chối khóa đã có phiên khác", async () => {
  const store = new MemorySessionStore();
  const uid = "11111111-1111-4111-8111-111111111111";
  const sid = "22222222-2222-4222-8222-222222222222";
  await store.claim(uid, sid, 5000, false);
  const sessions = { check: async (id: string, key: string) => {
    if (await store.remaining(id,key) === 0) throw new UnauthorizedException({code:"SESSION_IDLE_TIMEOUT"});
    if (await store.remaining(id, key) < 0) throw new UnauthorizedException({ code: "SESSION_REPLACED" });
  }, claim: (id: string, tokenSid: string, force = false) => store.claim(id, tokenSid, 5000, force) };
  let revoked: Row | undefined;
  const { service, createdRefreshTokens } = await makeService({ sessions, prisma: {
    refreshToken: { findUnique: async () => ({ id: "old", userId: uid, sessionId: sid, expiresAt: new Date(Date.now() + 60000), revokedAt: null }), updateMany: async ({ where }: { where: Row }) => { revoked = where; return { count: 1 }; } },
    $transaction: async (callback: (tx: unknown) => unknown) => callback({ $executeRaw: async () => 1, user: { findUnique: async () => ({ isActive: true, credentialVersion: 0 }) }, refreshToken: { updateMany: async () => ({ count: 1 }), create: async ({ data }: { data: Row }) => createdRefreshTokens.push(data) } }),
  } });
  const refreshed = await service.refresh({ refreshToken: "old" });
  assert.equal(JSON.parse(refreshed.accessToken).payload.sid, sid);
  assert.equal(createdRefreshTokens[0].sessionId, sid);
  await store.release(uid, sid);
  await assert.rejects(service.refresh({ refreshToken: "old" }), (error: unknown) => http(error).getResponse().code === "SESSION_IDLE_TIMEOUT");
  assert.equal(createdRefreshTokens.length, 1);
  await store.claim(uid, "different", 5000, true);
  await assert.rejects(service.refresh({ refreshToken: "old" }), (error: unknown) => http(error).getResponse().code === "SESSION_REPLACED");
  assert.equal(revoked?.sessionId, sid);
});

test("logout chỉ giải phóng khóa của refresh token còn hiệu lực", async () => {
  const store = new MemorySessionStore();
  await store.claim("user", "sid", 5000, false);
  const sessions = { release: (user: string, sid: string) => store.release(user, sid) };
  const { service } = await makeService({ sessions, prisma: { refreshToken: { findUnique: async () => ({ userId: "user", sessionId: "sid", revokedAt: null }), updateMany: async () => ({ count: 1 }) } } });
  await service.logout({ refreshToken: "logout" });
  assert.equal(await store.claim("user", "next", 5000, false), true);
});


test("logout không giải phóng khóa nếu refresh đã xoay token trước khi thu hồi", async () => {
  const store = new MemorySessionStore();
  await store.claim("user", "sid", 5000, false);
  const sessions = { release: (user: string, sid: string) => store.release(user, sid) };
  const { service } = await makeService({ sessions, prisma: { refreshToken: { findUnique: async () => ({ userId: "user", sessionId: "sid", revokedAt: null }), updateMany: async () => ({ count: 0 }) } } });
  await service.logout({ refreshToken: "old" });
  assert.equal(await store.touch("user", "sid", 5000), true);
});

test("browser logout thu hồi toàn bộ token cùng sid kể cả cookie vừa xoay vòng", async () => {
  const events: string[] = [];
  let revoked: Row | undefined;
  const { service } = await makeService({ sessions: { release: async () => { events.push("release"); return true; } }, prisma: {
    refreshToken: { findUnique: async () => ({ userId: "user-id", sessionId: "sid-id", revokedAt: new Date() }) },
    $transaction: async (callback: (tx: unknown) => unknown) => callback({
      $executeRaw: async () => { events.push("user-lock"); return 1; },
      refreshToken: { updateMany: async ({ where }: { where: Row }) => { events.push("revoke"); revoked = where; return { count: 1 }; } },
    }),
  } });
  assert.deepEqual(await service.logout({ refreshToken: "old-cookie" }, true), { success: true });
  assert.deepEqual(events, ["user-lock", "revoke", "release"]);
  assert.deepEqual(revoked, { userId: "user-id", sessionId: "sid-id", revokedAt: null });
});

test("refresh không tạo token khi mật khẩu đổi trong lúc chờ khóa user", async () => {
  let created = false; let released = false;
  const { service } = await makeService({ sessions: { check: async () => ({}), claim: async () => true, release: async () => { released = true; return true; } }, prisma: {
    refreshToken: { findUnique: async () => ({ id: "old-id", userId: "user-id", sessionId: "sid-id", expiresAt: new Date(Date.now() + 60000), revokedAt: null }) },
    $transaction: async (callback: (tx: unknown) => unknown) => callback({
      $executeRaw: async () => 1,
      user: { findUnique: async () => ({ isActive: true, credentialVersion: 1 }) },
      refreshToken: { create: async () => { created = true; }, updateMany: async () => ({ count: 1 }) },
    }),
  } });
  await assert.rejects(service.refresh({ refreshToken: "old-cookie" }), (error: unknown) => http(error).getResponse().code === "INVALID_REFRESH_TOKEN");
  assert.equal(created, false);
  assert.equal(released, false, "Không xóa SID của phiên mới vừa được cấp sau đổi mật khẩu");
});
