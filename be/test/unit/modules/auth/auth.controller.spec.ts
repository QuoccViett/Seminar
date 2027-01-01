import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ValidationPipe } from "@nestjs/common";
import type { CurrentUser } from "../../../../src/common/decorators/current-user.js";
import { JwtAuthGuard } from "../../../../src/common/guards/jwt-auth.guard.js";
import { AuthController } from "../../../../src/modules/auth/auth.controller.js";
import { ChangePasswordDto } from "../../../../src/modules/auth/dto/change-password.dto.js";
import { LoginDto } from "../../../../src/modules/auth/dto/login.dto.js";
import { RefreshTokenDto } from "../../../../src/modules/auth/dto/refresh-token.dto.js";
import { LoginChallengeDto, LoginMfaDto } from "../../../../src/modules/auth/dto/login-mfa.dto.js";

const CURRENT_USER: CurrentUser = {
  id: "11111111-1111-4111-8111-111111111111",
  role: "ADMIN",
  unitId: null,
};

function getStatus(error: unknown): number | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "getStatus" in error &&
    typeof error.getStatus === "function"
  ) {
    return error.getStatus();
  }
  return undefined;
}

function makeController() {
  const calls: Record<string, unknown[][]> = {};
  const record = (name: string) => async (...args: unknown[]) => {
    (calls[name] ??= []).push(args);
    return { handledBy: name };
  };
  const service = {
    login: record("login"),
    startLogin: record("startLogin"),
    verifyLoginMfa: record("verifyLoginMfa"),
    cancelLoginMfa: record("cancelLoginMfa"),
    getMe: record("getMe"),
    refresh: record("refresh"),
    logout: record("logout"),
    changePassword: record("changePassword"),
  };
  return { controller: new AuthController(service as never), calls };
}

// Chạy DTO qua ValidationPipe giống khi Nest xử lý request thật.
async function validate<T extends object>(
  dtoClass: new () => T,
  body: unknown,
): Promise<T> {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    expectedType: dtoClass,
  });
  return pipe.transform(body, { type: "body", metatype: dtoClass });
}

function guardsOf(handler: object): unknown[] {
  return Reflect.getMetadata("__guards__", handler) ?? [];
}

function httpCodeOf(handler: object): number | undefined {
  return Reflect.getMetadata("__httpCode__", handler);
}

// ---------- Chuyển tiếp xuống service ----------

/** Chuyển dữ liệu và IP từ controller sang service để audit ghi đúng nguồn đăng nhập */
test("login forwards the body to AuthService.login", async () => {
  const { controller, calls } = makeController();
  const body = { username: "admin", password: "secret" } as LoginDto;

  const result = await controller.login(body, "127.0.0.1");

  assert.deepEqual(result, { handledBy: "login" });
  assert.deepEqual(calls.login?.[0], [body, "127.0.0.1"]);
});

test("getMe passes the current user's id", async () => {
  const { controller, calls } = makeController();

  await controller.getMe(CURRENT_USER);

  assert.deepEqual(calls.getMe?.[0], [CURRENT_USER.id]);
});

test("hai bước đăng nhập chuyển đúng dữ liệu, IP và không đặt cookie khi mới có challenge", async () => {
  const { controller, calls } = makeController();
  const start = { username: "admin", password: "secret" };
  await controller.startLogin(start, "127.0.0.1");
  assert.deepEqual(calls.startLogin?.[0], [start, "127.0.0.1"]);
  const verify = { challengeToken: "A".repeat(43), otp: "654321", force: true };
  await controller.verifyLoginMfa(verify, "127.0.0.1");
  assert.deepEqual(calls.verifyLoginMfa?.[0], [verify, "127.0.0.1"]);
  await controller.cancelLoginMfa({ challengeToken: verify.challengeToken });
  assert.deepEqual(calls.cancelLoginMfa?.[0], [{ challengeToken: verify.challengeToken }]);
  let cookieSent = false;
  const challenge = { mfaRequired: true, challengeToken: verify.challengeToken, expiresIn: 300 };
  const browserController = new AuthController({ startLogin: async () => challenge } as never, {
    isBrowser: () => true, assertTrusted: () => {}, send: () => { cookieSent = true; },
  } as never);
  assert.deepEqual(await browserController.startLogin(start), challenge);
  assert.equal(cookieSent, false);
});

test("DTO bước hai lọc trường lạ, chặn rỗng và giao kiểm tra format về service trả 401 thống nhất (SEC-I01)", async () => {
  const challengeToken = "A".repeat(43);
  const dto = await validate(LoginMfaDto, { challengeToken, otp: "654321", password: "not-retained" });
  assert.equal(dto.challengeToken, challengeToken);
  assert.equal("password" in dto, false);
  await validate(LoginMfaDto, { challengeToken, otp: "A".repeat(22) });
  await validate(LoginMfaDto, { challengeToken: "bogus-xxx", otp: "000000" });
  await assert.rejects(validate(LoginMfaDto, { challengeToken, otp: "" }), (error: unknown) => getStatus(error) === 400);
  await assert.rejects(validate(LoginChallengeDto, { challengeToken: "" }), (error: unknown) => getStatus(error) === 400);
});

test("refresh forwards the body to AuthService.refresh", async () => {
  const { controller, calls } = makeController();
  const body = { refreshToken: "abc" } as RefreshTokenDto;

  await controller.refresh(body);

  assert.deepEqual(calls.refresh?.[0], [body]);
});

test("logout forwards the body to AuthService.logout", async () => {
  const { controller, calls } = makeController();
  const body = { refreshToken: "abc" } as RefreshTokenDto;

  await controller.logout(body);

  assert.deepEqual(calls.logout?.[0], [body]);
});

/** Giữ định danh phiên và IP khi chuyển yêu cầu đổi mật khẩu để audit không mất nguồn */
test("changePassword passes the current user and the body", async () => {
  const { controller, calls } = makeController();
  const body = {
    currentPassword: "old-password",
    newPassword: "new-password-123",
  } as ChangePasswordDto;

  await controller.changePassword(CURRENT_USER, body, "127.0.0.1");

  assert.deepEqual(calls.changePassword?.[0], [CURRENT_USER, body, "127.0.0.1"]);
});

// ---------- Bảo vệ route ----------

test("login, refresh and logout are public (no guard)", () => {
  assert.equal(guardsOf(AuthController.prototype.login).length, 0);
  assert.equal(guardsOf(AuthController.prototype.startLogin).length, 0);
  assert.equal(guardsOf(AuthController.prototype.verifyLoginMfa).length, 0);
  assert.equal(guardsOf(AuthController.prototype.cancelLoginMfa).length, 0);
  assert.equal(guardsOf(AuthController.prototype.refresh).length, 0);
  assert.equal(guardsOf(AuthController.prototype.logout).length, 0);
});

test("getMe and changePassword require JwtAuthGuard", () => {
  assert.deepEqual(guardsOf(AuthController.prototype.getMe), [JwtAuthGuard]);
  assert.deepEqual(guardsOf(AuthController.prototype.changePassword), [
    JwtAuthGuard,
  ]);
});

test("POST endpoints answer 200 instead of the default 201", () => {
  for (const handler of [
    AuthController.prototype.login,
    AuthController.prototype.startLogin,
    AuthController.prototype.verifyLoginMfa,
    AuthController.prototype.cancelLoginMfa,
    AuthController.prototype.refresh,
    AuthController.prototype.logout,
    AuthController.prototype.changePassword,
  ]) {
    assert.equal(httpCodeOf(handler), 200);
  }
});

// ---------- Kiểm tra DTO ----------

test("LoginDto accepts valid input and strips unknown fields", async () => {
  const dto = await validate(LoginDto, {
    username: "admin",
    password: "secret",
    role: "ADMIN",
  });

  assert.equal(dto.username, "admin");
  assert.equal("role" in dto, false);
});

test("LoginDto rejects a missing password", async () => {
  await assert.rejects(
    validate(LoginDto, { username: "admin" }),
    (error: unknown) => getStatus(error) === 400,
  );
});

test("LoginDto rejects an empty username", async () => {
  await assert.rejects(
    validate(LoginDto, { username: "", password: "secret" }),
    (error: unknown) => getStatus(error) === 400,
  );
});

test("RefreshTokenDto rejects an empty refresh token", async () => {
  await assert.rejects(
    validate(RefreshTokenDto, { refreshToken: "" }),
    (error: unknown) => getStatus(error) === 400,
  );
});

test("ChangePasswordDto accepts a strong password of 12 to 72 characters without spaces", async () => {
  const dto = await validate(ChangePasswordDto, {
    currentPassword: "old-password",
    newPassword: "Str0ng#Pass!2027",
  });

  assert.equal(dto.newPassword, "Str0ng#Pass!2027");
});

test("ChangePasswordDto rejects a new password shorter than 12 characters", async () => {
  await assert.rejects(
    validate(ChangePasswordDto, {
      currentPassword: "old-password",
      newPassword: "short",
    }),
    (error: unknown) => getStatus(error) === 400,
  );
});

test("ChangePasswordDto rejects a new password longer than 72 characters", async () => {
  await assert.rejects(
    validate(ChangePasswordDto, {
      currentPassword: "old-password",
      newPassword: "a".repeat(73),
    }),
    (error: unknown) => getStatus(error) === 400,
  );
});

test("force phải là boolean và heartbeat yêu cầu guard, trả 204", async () => {
  assert.equal((await validate(LoginDto, { username: "admin", password: "secret", force: true })).force, true);
  await assert.rejects(validate(LoginDto, { username: "admin", password: "secret", force: "true" }), (error: unknown) => getStatus(error) === 400);
  assert.deepEqual(guardsOf(AuthController.prototype.heartbeat), [JwtAuthGuard]);
  assert.equal(httpCodeOf(AuthController.prototype.heartbeat), 204);
  assert.equal(Reflect.getMetadata("auth:allow-password-change", AuthController.prototype.heartbeat), true);
});
