import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { HttpLoggingMiddleware } from "../../../../src/common/middleware/http-logging.middleware.js";
import type { Request, Response } from "express";
import { ConfigService } from "@nestjs/config";
import { RuntimeCache } from "../../../../src/common/services/runtime-cache.service.js";

/** Kiểm tra cả log lúc nhận và hoàn tất không chứa bí mật trong URL, header hoặc body
 * Giả lập response phát sự kiện finish và thu log để kiểm tra dữ liệu ở ranh giới ghi
 */
test("log HTTP chỉ ghi metadata cho phép", () => {
  const middleware = new HttpLoggingMiddleware();
  const messages: string[] = [];
  (middleware as unknown as { logger: { log: (value: string) => void } }).logger.log = (value) => messages.push(value);
  const response = Object.assign(new EventEmitter(), { setHeader: () => {}, statusCode: 200 });
  const request = { method: "POST", path: "/token-bi-mat", query: { token: "token-bi-mat" }, headers: { authorization: "token-bi-mat" }, body: { password: "mat-khau-thu" } };
  let nextCalled = false;
  middleware.use(request as unknown as Request, response as unknown as Response, () => { nextCalled = true; });
  response.emit("finish");
  assert.equal(nextCalled, true);
  assert.equal(messages.length, 2);
  assert.doesNotMatch(messages.join(" "), /token-bi-mat|mat-khau-thu/);
});

test("lưu điểm giữ cache danh tính, sửa tài khoản vẫn thu hồi ngay dữ liệu quyền cũ", async () => {
  const cache = new RuntimeCache(new ConfigService());
  const middleware = new HttpLoggingMiddleware();
  (middleware as unknown as { logger: { log: () => void } }).logger.log = () => {};
  let role = "ADMIN"; let userReads = 0; let dashboardReads = 0;
  const user = () => cache.remember("auth:user:0", 5000, async () => { userReads++; return { role }; });
  const dashboard = () => cache.remember("dashboard:period", 5000, async () => ++dashboardReads);
  const finish = (path: string, method = "PUT") => {
    const response = Object.assign(new EventEmitter(), { setHeader: () => {}, statusCode: 200 });
    middleware.use({ method, path } as Request, response as unknown as Response, () => {});
    response.emit("finish");
  };
  assert.equal((await user()).role, "ADMIN"); assert.equal(await dashboard(), 1);
  finish("/api/v1/auth/heartbeat", "POST");
  assert.equal((await user()).role, "ADMIN"); assert.equal(userReads, 1);
  assert.equal(await dashboard(), 1, "Heartbeat không xóa cache dữ liệu không thay đổi");
  finish("/api/v1/evaluations/evaluation/scores/criterion/self");
  await cache.invalidateBusiness(); // Hook của use-case chạy sau commit, không dựa vào sự kiện finish.
  assert.equal((await user()).role, "ADMIN"); assert.equal(userReads, 1);
  assert.equal(await dashboard(), 2);
  role = "UNIT";
  await cache.invalidateUser("user");
  finish("/api/v1/users/user");
  assert.equal((await user()).role, "UNIT"); assert.equal(userReads, 2);
});
