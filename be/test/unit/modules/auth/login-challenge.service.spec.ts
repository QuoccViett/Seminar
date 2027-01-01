import assert from "node:assert/strict";
import { test } from "node:test";
import { ConflictException } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { Redis } from "ioredis";
import { LoginChallengeService } from "../../../../src/modules/auth/login-challenge.service.js";

const user = { id: "test-user", credentialVersion: 3 };
const isExpired = (error: unknown) => (error as { getResponse(): { code: string } }).getResponse().code === "MFA_CHALLENGE_EXPIRED";

test("challenge chỉ giữ danh tính đã kiểm mật khẩu, cho thử lại rồi chỉ hoàn tất một lần", async () => {
  const service = new LoginChallengeService();
  const challenge = await service.issue(user);
  assert.equal(challenge.mfaRequired, true);
  assert.equal(challenge.expiresIn, 300);
  assert.match(challenge.challengeToken, /^[A-Za-z0-9_-]{43}$/);
  const entry = await service.attempt(challenge.challengeToken);
  assert.equal(entry.userId, user.id);
  assert.equal(entry.credentialVersion, 3);
  assert.equal(entry.attempts, 1);
  assert.equal((await service.attempt(challenge.challengeToken)).attempts, 2);
  await service.consume(challenge.challengeToken);
  await assert.rejects(service.attempt(challenge.challengeToken), isExpired);
  await assert.rejects(service.consume(challenge.challengeToken), isExpired);
});

test("challenge hết hiệu lực sau năm lượt hoặc khi người dùng hủy (SEC-I05)", async () => {
  const service = new LoginChallengeService();
  const challenge = await service.issue(user);
  for (let attempt = 1; attempt <= 5; attempt++) assert.equal((await service.attempt(challenge.challengeToken)).attempts, attempt);
  await assert.rejects(service.attempt(challenge.challengeToken), isExpired);
  const cancelled = await service.issue(user);
  assert.deepEqual(await service.cancel(cancelled.challengeToken), { success: true });
  assert.deepEqual(await service.cancel(cancelled.challengeToken), { success: true });
  await assert.rejects(service.attempt(cancelled.challengeToken), isExpired);
});

test("challenge hết hạn sau năm phút dù chưa có lần xác minh nào", async (context) => {
  let now = 1_000_000;
  context.mock.method(Date, "now", () => now);
  const service = new LoginChallengeService();
  const challenge = await service.issue(user);
  now += 300_000;
  await assert.rejects(service.attempt(challenge.challengeToken), isExpired);
});

test("Redis không khả dụng phải từ chối tạo challenge thay vì cấp quyền trong bộ nhớ cục bộ", async () => {
  const service = new LoginChallengeService({ set: async () => { throw new Error("private Redis failure"); } } as never);
  await assert.rejects(service.issue(user), (error: unknown) => {
    const response = (error as { getStatus(): number; getResponse(): { code: string } });
    assert.equal(response.getStatus(), 503);
    assert.equal(response.getResponse().code, "MFA_CHALLENGE_UNAVAILABLE");
    assert.ok(!JSON.stringify(response.getResponse()).includes("private Redis failure"));
    return true;
  });
});

test("hai yêu cầu cùng challenge chỉ có một yêu cầu được thay SID; xung đột phiên giữ hạn gốc", async (context) => {
  let now = 1_000_000;
  context.mock.method(Date, "now", () => now);
  const service = new LoginChallengeService();
  const challenge = await service.issue(user);
  let claims = 0;
  const race = await Promise.allSettled([
    service.finish(challenge.challengeToken, async () => { claims++; }),
    service.finish(challenge.challengeToken, async () => { claims++; }),
  ]);
  assert.equal(claims, 1);
  assert.equal(race.filter(value => value.status === "fulfilled").length, 1);
  const conflict = await service.issue(user);
  now += 200_000;
  await assert.rejects(service.finish(conflict.challengeToken, async () => { throw new ConflictException({ code: "SESSION_ACTIVE_ELSEWHERE" }); }));
  await service.attempt(conflict.challengeToken);
  now += 100_000;
  await assert.rejects(service.attempt(conflict.challengeToken), isExpired);
});

test("hủy trong khi đang kiểm tra phiên không làm challenge sống lại khi báo trùng phiên", async () => {
  const service = new LoginChallengeService();
  const challenge = await service.issue(user);
  let finishClaim!: () => void;
  let entered!: () => void;
  const claiming = new Promise<void>(resolve => { entered = resolve; });
  const claim = new Promise<void>(resolve => { finishClaim = resolve; });
  const pending = service.finish(challenge.challengeToken, async () => {
    entered();
    await claim;
    throw new ConflictException({ code: "SESSION_ACTIVE_ELSEWHERE" });
  });
  await claiming;
  await service.cancel(challenge.challengeToken);
  finishClaim();
  await assert.rejects(pending);
  await assert.rejects(service.attempt(challenge.challengeToken), isExpired);
});

test("Redis chia sẻ lượt thử, lấy challenge nguyên tử, giữ hạn khi xung đột và tôn trọng lệnh hủy giữa hai instance", { skip: !process.env.TEST_REDIS_URL }, async () => {
  const redis = new Redis(process.env.TEST_REDIS_URL!, { maxRetriesPerRequest: 2 });
  const first = new LoginChallengeService(redis);
  const second = new LoginChallengeService(redis);
  const keys: string[] = [];
  const issue = async () => {
    const challenge = await first.issue({ id: randomUUID(), credentialVersion: 7 });
    const key = `mfa-login:${createHash("sha256").update(challenge.challengeToken).digest("hex")}`;
    keys.push(key);
    return { ...challenge, key };
  };
  try {
    const challenge = await issue();
    assert.equal((await first.attempt(challenge.challengeToken)).attempts, 1);
    assert.equal((await second.attempt(challenge.challengeToken)).attempts, 2);
    assert.ok(await redis.pttl(challenge.key) > 0);
    let claims = 0;
    const race = await Promise.allSettled([
      first.finish(challenge.challengeToken, async () => { claims++; }),
      second.finish(challenge.challengeToken, async () => { claims++; }),
    ]);
    assert.equal(claims, 1);
    assert.equal(race.filter(value => value.status === "fulfilled").length, 1);
    await assert.rejects(second.attempt(challenge.challengeToken), isExpired);

    const conflict = await issue();
    await first.attempt(conflict.challengeToken);
    const ttl = await redis.pttl(conflict.key);
    await assert.rejects(second.finish(conflict.challengeToken, async () => { throw new ConflictException({ code: "SESSION_ACTIVE_ELSEWHERE" }); }));
    assert.ok(await redis.pttl(conflict.key) <= ttl);
    assert.equal((await second.attempt(conflict.challengeToken)).attempts, 2);

    let entered!: () => void;
    let rejectClaim!: () => void;
    const inClaim = new Promise<void>(resolve => { entered = resolve; });
    const continueClaim = new Promise<void>(resolve => { rejectClaim = resolve; });
    const pending = first.finish(conflict.challengeToken, async () => { entered(); await continueClaim; throw new ConflictException({ code: "SESSION_ACTIVE_ELSEWHERE" }); });
    await inClaim;
    await second.cancel(conflict.challengeToken);
    rejectClaim();
    await assert.rejects(pending);
    await assert.rejects(first.attempt(conflict.challengeToken), isExpired);
    assert.equal(await redis.get(conflict.key), "cancelled");

    const limited = await issue();
    for (let attempt = 0; attempt < 5; attempt++) await (attempt % 2 ? first : second).attempt(limited.challengeToken);
    await assert.rejects(first.attempt(limited.challengeToken), isExpired);
    const expired = await issue();
    await redis.pexpire(expired.key, 1);
    await new Promise(resolve => setTimeout(resolve, 10));
    await assert.rejects(second.attempt(expired.challengeToken), isExpired);
  } finally { if (keys.length) await redis.del(...keys); await redis.quit(); }
});
