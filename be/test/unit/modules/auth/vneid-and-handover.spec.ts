import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DEMO_VNEID_IDENTITIES, VneidProvider } from "../../../../src/modules/auth/vneid.provider.js";
import { AuthService } from "../../../../src/modules/auth/auth.service.js";
import { LoginChallengeService } from "../../../../src/modules/auth/login-challenge.service.js";
import { UsersService } from "../../../../src/modules/users/users.service.js";
import { UnitsService } from "../../../../src/modules/units/units.service.js";

test("VneidProvider trả đúng 10 hồ sơ công dân mẫu mức 2 ở chế độ mock và tắt sạch khi disabled", () => {
  const mock = new VneidProvider(new ConfigService({ VNEID_MODE: "mock", VNEID_REQUIRED_ROLES: "ADMIN,UNIT" }));
  assert.equal(mock.isEnabled(), true);
  assert.equal(mock.listDemoIdentities().length, 10);
  assert.equal(mock.verifyDemoIdentity("vneid-demo-01")?.level, 2);
  assert.equal(mock.verifyDemoIdentity("unknown"), null);
  assert.deepEqual(mock.status({ role: "UNIT", vneidSubject: null }), {
    vneidAvailable: true,
    vneidLinked: false,
    vneidRequired: true,
    vneidLinkRequired: true,
  });
  assert.throws(() => mock.assertAuthorized({ role: "UNIT", vneidSubject: null }, false), /liên kết tài khoản định danh điện tử VNeID/);
  assert.doesNotThrow(() => mock.assertAuthorized({ role: "UNIT", vneidSubject: null }, true));
  assert.doesNotThrow(() => mock.assertAuthorized({ role: "UNIT", vneidSubject: "vneid-demo-01" }, false));

  const disabled = new VneidProvider(new ConfigService({ VNEID_MODE: "disabled", VNEID_REQUIRED_ROLES: "ADMIN,UNIT" }));
  assert.equal(disabled.isEnabled(), false);
  assert.equal(disabled.isRequiredForRole("UNIT"), false);
  assert.deepEqual(disabled.listDemoIdentities(), []);
  assert.equal(disabled.verifyDemoIdentity("vneid-demo-01"), null);
});

test("AuthService.vneidMockLogin chặn tài khoản chưa liên kết, bị khóa, chưa đổi mật khẩu lần đầu và chưa bật 2FA", async () => {
  const vneid = new VneidProvider(new ConfigService({ VNEID_MODE: "mock" }));
  let storedUser: Record<string, unknown> | null = null;
  let mfaEnrollmentRequired = false;
  const prisma = {
    user: {
      findUnique: async () => storedUser,
    },
  };
  const mfa = {
    status: async () => ({ mfaAvailable: true, mfaEnabled: !mfaEnrollmentRequired, mfaRequired: true, mfaEnrollmentRequired }),
  };
  const service = new AuthService(prisma as never, {} as never, new ConfigService(), undefined, undefined, undefined, undefined, mfa as never, undefined, vneid);

  await assert.rejects(() => service.vneidMockLogin({ subject: "vneid-demo-07" }), /chưa được liên kết/);

  storedUser = { id: "u1", username: "coso01", passwordHash: "h", fullName: "A", role: "UNIT", unitId: "unit1", isActive: false, mustChangePassword: false, credentialVersion: 0, unit: { isActive: true } };
  await assert.rejects(() => service.vneidMockLogin({ subject: "vneid-demo-02" }), /đang bị khóa hoặc đã bàn giao/);

  storedUser = { ...storedUser, isActive: true, unit: { isActive: false } };
  await assert.rejects(() => service.vneidMockLogin({ subject: "vneid-demo-02" }), /Đơn vị của tài khoản này đang bị khóa/);

  storedUser = { ...storedUser, isActive: true, mustChangePassword: true, unit: { isActive: true } };
  await assert.rejects(() => service.vneidMockLogin({ subject: "vneid-demo-02" }), /Lần đăng nhập đầu tiên cần dùng tên đăng nhập và mật khẩu/);

  storedUser = { ...storedUser, mustChangePassword: false };
  mfaEnrollmentRequired = true;
  await assert.rejects(() => service.vneidMockLogin({ subject: "vneid-demo-02" }), /chưa hoàn tất bật xác thực hai bước/);
});

test("AuthService.vneidMockLogin lần 2 trở đi mở challenge 2FA và ghi audit LOGIN_VNEID_SUCCESS khi xác minh OTP", async () => {
  const vneid = new VneidProvider(new ConfigService({ VNEID_MODE: "mock", VNEID_REQUIRED_ROLES: "ADMIN,UNIT" }));
  const challenges = new LoginChallengeService();
  const audits: Array<Record<string, unknown>> = [];
  const user = {
    id: "00000000-0000-4000-8000-000000000301",
    username: "coso01",
    passwordHash: "hash",
    fullName: "Cán bộ 01",
    role: "UNIT",
    unitId: "00000000-0000-4000-8000-000000000101",
    isActive: true,
    mustChangePassword: false,
    credentialVersion: 1,
    vneidSubject: "vneid-demo-02",
    vneidCitizenId: "079201000002",
    vneidFullName: "Trần Thị Lan Anh",
    vneidLevel: 2,
    vneidLinkedAt: new Date(),
    unit: { isActive: true },
  };
  const prisma = {
    user: { findUnique: async () => user },
    $transaction: async (fn: (tx: unknown) => unknown) => fn({
      user: { updateMany: async () => ({ count: 1 }) },
      refreshToken: { updateMany: async () => ({ count: 0 }), create: async () => ({}) },
    }),
  };
  const jwt = { signAsync: async (payload: unknown) => JSON.stringify(payload) };
  const audit = { record: async (entry: Record<string, unknown>) => { audits.push(entry); } };
  const mfa = {
    status: async () => ({ mfaAvailable: true, mfaEnabled: true, mfaRequired: true, mfaEnrollmentRequired: false }),
    verifyLogin: async (_u: unknown, otp: unknown, claim: () => Promise<void>) => {
      if (!otp) throw new UnauthorizedException({ code: "MFA_REQUIRED", message: "Nhập OTP." });
      if (otp !== "654321") throw new UnauthorizedException({ code: "MFA_INVALID", message: "OTP sai." });
      await claim();
    },
  };
  const service = new AuthService(prisma as never, jwt as never, new ConfigService(), audit as never, undefined, undefined, undefined, mfa as never, challenges, vneid);

  const step1 = await service.vneidMockLogin({ subject: "vneid-demo-02" });
  assert.ok("mfaRequired" in step1 && step1.mfaRequired === true);
  assert.equal("accessToken" in step1, false);

  const step2 = await service.verifyLoginMfa({ challengeToken: step1.challengeToken, otp: "654321" });
  assert.ok(step2.accessToken);
  assert.equal(step2.user.vneidSubject, "vneid-demo-02");
  assert.equal(step2.user.vneidLinkRequired, false);
  assert.ok(audits.some((entry) => entry.action === "LOGIN_VNEID_SUCCESS"));
});

test("UsersService.linkVneid liên kết, chống trùng VNeID, chặn UNIT tự gỡ khi bắt buộc và cho ADMIN gỡ", async () => {
  const vneid = new VneidProvider(new ConfigService({ VNEID_MODE: "mock", VNEID_REQUIRED_ROLES: "UNIT" }));
  const admin = { id: "admin-1", role: "ADMIN" as const, unitId: null };
  const unitUser = { id: "u1", role: "UNIT" as const, unitId: "unit1" };
  let conflictId: string | null = null;
  let currentVneidSubject: string | null = null;
  const updates: Record<string, unknown>[] = [];
  const tx = {
    $executeRaw: async () => 1,
    user: {
      findUnique: async () => ({ id: "u1", username: "coso01", fullName: "A", email: null, phone: null, role: "UNIT", unitId: "unit1", isActive: true, vneidSubject: currentVneidSubject, vneidCitizenId: null, vneidFullName: null, vneidLevel: null, vneidLinkedAt: null, mustChangePassword: false, credentialsSentAt: null, lastLoginAt: null, createdAt: new Date(), updatedAt: new Date() }),
      findFirst: async () => (conflictId ? { id: conflictId } : null),
      update: async ({ data }: { data: Record<string, unknown> }) => {
        updates.push(data);
        currentVneidSubject = (data.vneidSubject as string | null) ?? null;
        return { id: "u1", username: "coso01", ...data };
      },
    },
  };
  const prisma = {
    user: { findUnique: async () => ({ id: "admin-1", role: "ADMIN", mustChangePassword: false, vneidSubject: "vneid-demo-01" }) },
    $transaction: async (fn: (client: typeof tx) => unknown) => fn(tx),
  };
  const service = new UsersService(prisma as never, new ConfigService(), undefined, undefined, undefined, vneid);

  conflictId = "other-user";
  await assert.rejects(() => service.linkVneid("u1", unitUser, DEMO_VNEID_IDENTITIES[6].subject), /đã được liên kết với một tài khoản khác/);

  conflictId = null;
  await service.linkVneid("u1", unitUser, DEMO_VNEID_IDENTITIES[6].subject);
  assert.equal(updates[0].vneidSubject, "vneid-demo-07");
  assert.equal(updates[0].vneidCitizenId, "079201000007");
  assert.equal(updates[0].vneidLevel, 2);

  await assert.rejects(() => service.linkVneid("u1", unitUser, null), /luôn duy trì liên kết VNeID cá nhân/);
  await assert.rejects(() => service.linkVneid("u1", unitUser, DEMO_VNEID_IDENTITIES[7].subject), /đã gắn định danh VNeID cá nhân/);

  await service.linkVneid("u1", admin, null);
  assert.equal(updates[1].vneidSubject, null);
  assert.equal(updates[1].vneidCitizenId, null);
});

test("UnitsService.handover khóa người phụ trách cũ và mở lại cán bộ cũ trong cùng transaction", async () => {
  const vneid = new VneidProvider(new ConfigService({ VNEID_MODE: "mock" }));
  const unitId = "00000000-0000-4000-8000-000000000101";
  const userA = { id: "00000000-0000-4000-8000-000000000301", username: "coso01_a", fullName: "Cán bộ A", email: null, phone: null, role: "UNIT", unitId, isActive: false, vneidSubject: "vneid-demo-02", vneidCitizenId: "079201000002", vneidFullName: "Trần Thị Lan Anh", vneidLevel: 2, vneidLinkedAt: new Date() };
  const userB = { id: "00000000-0000-4000-8000-000000000302", username: "coso01_b", fullName: "Cán bộ B", email: null, phone: null, role: "UNIT", unitId, isActive: true, vneidSubject: "vneid-demo-07", vneidCitizenId: "079201000007", vneidFullName: "Huỳnh Tấn Phát", vneidLevel: 2, vneidLinkedAt: new Date() };
  const updates: Array<{ id: string; data: Record<string, unknown> }> = [];
  const audits: Array<Record<string, unknown>> = [];
  const tx = {
    $executeRaw: async () => 1,
    unit: { findUnique: async () => ({ id: unitId, code: "DV01", name: "Đơn vị 01", isActive: true }) },
    user: {
      findMany: async () => [userA, userB],
      findFirst: async () => null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        updates.push({ id: where.id, data });
        return where.id === userA.id ? { ...userA, isActive: true } : { ...userB, isActive: false };
      },
    },
    refreshToken: { updateMany: async () => ({ count: 1 }) },
    webPushSubscription: { updateMany: async () => ({ count: 0 }) },
  };
  const prisma = {
    unit: { findUnique: async () => ({ id: unitId, code: "DV01", name: "Đơn vị 01", unitType: null, sortOrder: 1, isActive: true, createdAt: new Date(), updatedAt: new Date() }) },
    $transaction: async (fn: (client: typeof tx) => unknown) => fn(tx),
  };
  const audit = { record: async (entry: Record<string, unknown>) => { audits.push(entry); } };
  const service = new UnitsService(prisma as never, audit as never, undefined, new ConfigService(), undefined, vneid);

  const result = await service.handover(unitId, { mode: "REACTIVATE_EXISTING", targetUserId: userA.id, reason: "Cán bộ A quay lại phụ trách" }, "admin-1");
  assert.equal(result.previousUser?.id, userB.id);
  assert.equal(result.activeUser.id, userA.id);
  assert.equal(result.activeUser.isActive, true);
  assert.equal(updates[0].id, userB.id);
  assert.equal(updates[0].data.isActive, false);
  assert.equal(updates[1].id, userA.id);
  assert.equal(updates[1].data.isActive, true);
  assert.ok(audits.some((item) => item.action === "UNIT_HANDOVER"));
});
