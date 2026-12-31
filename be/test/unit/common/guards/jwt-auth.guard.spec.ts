import assert from "node:assert/strict";
import { test } from "node:test";
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { JwtAuthGuard, RolesGuard } from "../../../../src/common/guards/jwt-auth.guard.js";
import { RuntimeCache } from "../../../../src/common/services/runtime-cache.service.js";
import { ConfigService } from "@nestjs/config";
import { RequireFreshUser } from "../../../../src/common/decorators/require-fresh-user.decorator.js";
import { VneidProvider } from "../../../../src/modules/auth/vneid.provider.js";

test("cache dùng cho cả GET/POST, hook thu hồi quyền ngay và auth/me luôn đọc DB", async () => {
  let reads = 0; let active = true;
  const cache = new RuntimeCache(new ConfigService({ AUTH_CACHE_TTL_MS: 3000 }));
  const guard = new JwtAuthGuard({ verifyAsync: async () => ({ sub: "user", ver: 0, tokenUse: "access", sid: "sid-test", exp: 9999999999 }) } as never,
    { user: { findUnique: async () => { reads += 1; return { id: "user", role: "ADMIN", unitId: null, isActive: active, credentialVersion: 0, mustChangePassword: false }; } } } as never, cache);
  const request = { headers: { authorization: "Bearer fixture" }, method: "GET", originalUrl: "/api/v1/notifications/unread-count" };
  await guard.canActivate(createContext(request));
  active = false;
  await guard.canActivate(createContext(request));
  assert.equal(reads, 1);
  await guard.canActivate(createContext({ ...request, method: "POST" }));
  assert.equal(reads, 1);
  await assert.rejects(guard.canActivate(createContext({ ...request, originalUrl: "/api/v1/auth/me" })), UnauthorizedException);
  await cache.invalidateUser("user");
  await assert.rejects(guard.canActivate(createContext(request)), UnauthorizedException);
});

test("GET private bỏ cache khi handler hoặc controller yêu cầu user mới từ DB", async () => {
  let mustChangePassword = false;
  const cache = new RuntimeCache(new ConfigService({ AUTH_CACHE_TTL_MS: 3000 }));
  const guard = new JwtAuthGuard({ verifyAsync: async () => ({ sub: "user", ver: 0, tokenUse: "access", sid: "sid-test", exp: 9999999999 }) } as never,
    { user: { findUnique: async () => ({ id: "user", role: "ADMIN", unitId: null, isActive: true, credentialVersion: 0, mustChangePassword }) } } as never, cache);
  const request = { headers: { authorization: "Bearer fixture" }, method: "GET", originalUrl: "/api/v1/notifications/unread-count" };
  await guard.canActivate(createContext(request));
  mustChangePassword = true;
  await guard.canActivate(createContext(request));
  class PrivateController {}
  RequireFreshUser()(PrivateController);
  await assert.rejects(guard.canActivate(createContext(request, undefined, PrivateController)), ForbiddenException);
  const privateHandler = () => {};
  RequireFreshUser()(privateHandler);
  await assert.rejects(guard.canActivate(createContext(request, privateHandler)), ForbiddenException);
});

test("credentialVersion vẫn được so ở cache-hit và REQUIRE_FRESH_USER áp dụng cho POST", async () => {
  let version = 1; let reads = 0;
  const cache = new RuntimeCache(new ConfigService());
  const guard = new JwtAuthGuard({ verifyAsync: async () => ({ sub: "user", ver: version, tokenUse: "access", sid: "sid-test", exp: 9999999999 }) } as never,
    { user: { findUnique: async () => { reads++; return { id: "user", role: "ADMIN", unitId: null, isActive: true, credentialVersion: 1, mustChangePassword: false }; } } } as never, cache);
  const request = { headers: { authorization: "Bearer fixture" }, method: "POST", originalUrl: "/api/v1/notifications/test" };
  await guard.canActivate(createContext(request));
  version = 0;
  await assert.rejects(guard.canActivate(createContext(request)), UnauthorizedException);
  assert.equal(reads, 1);
  version = 1;
  const handler = () => {};
  RequireFreshUser()(handler);
  await guard.canActivate(createContext(request, handler));
  assert.equal(reads, 2);
});

type FakeRequest = {
  headers: { authorization?: string };
  user?: unknown;
};

function createContext(request: unknown, handler = function handler() {}, controller: unknown = "controller") {
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as never;
}

test("JWT guard resolves current role and unit from the database", async () => {
  const request: FakeRequest = { headers: { authorization: "Bearer valid-token" } };
  const jwtService = {
    verifyAsync: async () => ({
      sub: "user-id",
      tokenUse: "access", sid: "sid-test", ver: 0, exp: 9999999999,
      role: "ADMIN",
      unitId: "forged-unit",
    }),
  };
  const prisma = {
    user: {
      findUnique: async () => ({
        id: "user-id",
        role: "UNIT",
        unitId: "db-unit",
        isActive: true,
        credentialVersion: 0, mustChangePassword: false,
        unit: { isActive: true },
      }),
    },
  };
  const guard = new JwtAuthGuard(jwtService as never, prisma as never);

  assert.equal(await guard.canActivate(createContext(request)), true);
  assert.deepEqual(request.user, {
    id: "user-id",
    role: "UNIT",
    unitId: "db-unit",
    sid: "sid-test",
  });
});

test("JWT guard rejects requests without a Bearer token", async () => {
  const request: FakeRequest = { headers: {} };
  const guard = new JwtAuthGuard(
    { verifyAsync: async () => ({}) } as never,
    { user: { findUnique: async () => null } } as never,
  );

  await assert.rejects(
    guard.canActivate(createContext(request)),
    UnauthorizedException,
  );
});

test("roles guard rejects an authenticated user with the wrong role", () => {
  const request: FakeRequest = {
    headers: {},
    user: { id: "unit-user", role: "UNIT", unitId: "unit-id" },
  };
  const reflector = {
    getAllAndOverride: () => ["ADMIN"],
  };
  const guard = new RolesGuard(reflector as never);

  assert.throws(
    () => guard.canActivate(createContext(request)),
    ForbiddenException,
  );
});

test("JWT guard rejects a deactivated account even with a valid token", async () => {
  const request: FakeRequest = { headers: { authorization: "Bearer valid-token" } };
  const guard = new JwtAuthGuard(
    { verifyAsync: async () => ({ sub: "user-id", tokenUse: "access" }) } as never,
    {
      user: {
        findUnique: async () => ({
          id: "user-id",
          role: "ADMIN",
          unitId: null,
          isActive: false,
          unit: null,
        }),
      },
    } as never,
  );

  await assert.rejects(
    guard.canActivate(createContext(request)),
    UnauthorizedException,
  );
});

test("JWT guard rejects a refresh-style token that is not an access token", async () => {
  const request: FakeRequest = { headers: { authorization: "Bearer valid-token" } };
  const guard = new JwtAuthGuard(
    { verifyAsync: async () => ({ sub: "user-id", tokenUse: "refresh" }) } as never,
    { user: { findUnique: async () => null } } as never,
  );

  await assert.rejects(
    guard.canActivate(createContext(request)),
    UnauthorizedException,
  );
});

test("roles guard allows a request when no roles are required", () => {
  const guard = new RolesGuard({ getAllAndOverride: () => undefined } as never);

  assert.equal(guard.canActivate(createContext({ headers: {} })), true);
});
/** Phiên bản cũ không được dùng sau khi mật khẩu đã thay đổi
 * Dữ liệu giả kiểm tra quyết định guard, không thay thế kiểm thử cơ sở dữ liệu thật
 */
test("JWT guard từ chối phiên bản xác thực cũ", async () => {
  const guard = new JwtAuthGuard(
    { verifyAsync: async () => ({ sub: "user-id", tokenUse: "access", sid: "sid-test", ver: 0, exp: 9999999999 }) } as never,
    { user: { findUnique: async () => ({ id: "user-id", role: "ADMIN", unitId: null, isActive: true, credentialVersion: 1, mustChangePassword: false }) } } as never,
  );
  await assert.rejects(guard.canActivate(createContext({ headers: { authorization: "Bearer old" } })), UnauthorizedException);
});

/** Tài khoản còn cờ bắt buộc đổi mật khẩu bị chặn tại API nghiệp vụ dù JWT hợp lệ
 * Quyền được quyết định bởi backend thay vì trạng thái giao diện
 */
test("JWT guard chặn nghiệp vụ khi chưa đổi mật khẩu", async () => {
  const guard = new JwtAuthGuard(
    { verifyAsync: async () => ({ sub: "user-id", tokenUse: "access", sid: "sid-test", ver: 1, exp: 9999999999 }) } as never,
    { user: { findUnique: async () => ({ id: "user-id", role: "ADMIN", unitId: null, isActive: true, credentialVersion: 1, mustChangePassword: true }) } } as never,
  );
  await assert.rejects(guard.canActivate(createContext({ headers: { authorization: "Bearer valid" } })), ForbiddenException);
});


test("guard từ chối JWT thiếu sid và phiên đã bị thay thế trước khi đọc user", async () => {
  let reads = 0;
  const prisma = { user: { findUnique: async () => { reads++; return null; } } };
  const request = createContext({ headers: { authorization: "Bearer token" } });
  const missing = new JwtAuthGuard({ verifyAsync: async () => ({ sub: "user", ver: 0, tokenUse: "access", exp: 9999999999 }) } as never, prisma as never);
  await assert.rejects(missing.canActivate(request), UnauthorizedException);
  const replaced = new JwtAuthGuard({ verifyAsync: async () => ({ sub: "user", sid: "old", ver: 0, tokenUse: "access", exp: 9999999999 }) } as never, prisma as never, undefined, { check: async () => { throw new UnauthorizedException({ code: "SESSION_REPLACED" }); } } as never);
  await assert.rejects(replaced.canActivate(request), (error: unknown) => ((error as UnauthorizedException).getResponse() as { code: string }).code === "SESSION_REPLACED");
  assert.equal(reads, 0);
});

test("JWT guard chặn nghiệp vụ với 403 VNEID_LINK_REQUIRED khi vai trò bắt buộc chưa liên kết VNeID và mở cho route liên kết", async () => {
  const vneid = new VneidProvider(new ConfigService({ VNEID_MODE: "mock", VNEID_REQUIRED_ROLES: "ADMIN,UNIT" }));
  const guard = new JwtAuthGuard(
    { verifyAsync: async () => ({ sub: "user-id", tokenUse: "access", sid: "sid-test", ver: 0, exp: 9999999999 }) } as never,
    { user: { findUnique: async () => ({ id: "user-id", role: "UNIT", unitId: "unit-id", isActive: true, credentialVersion: 0, mustChangePassword: false, vneidSubject: null, unit: { isActive: true } }) } } as never,
    undefined,
    undefined,
    undefined,
    vneid,
  );
  await assert.rejects(
    guard.canActivate(createContext({ headers: { authorization: "Bearer valid" } })),
    (error: unknown) => error instanceof ForbiddenException && ((error.getResponse() as { code: string }).code === "VNEID_LINK_REQUIRED"),
  );
  const linkHandler = () => {};
  Reflect.defineMetadata("auth:allow-vneid-link", true, linkHandler);
  assert.equal(await guard.canActivate(createContext({ headers: { authorization: "Bearer valid" } }, linkHandler)), true);
});
