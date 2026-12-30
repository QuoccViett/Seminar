import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { Redis } from "ioredis";
import { MemorySessionStore, RedisSessionStore, SessionService, type SessionStore } from "../../../../src/common/session/session.service.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function checkStore(store: SessionStore) {
  assert.equal(await store.claim("a", "one", 200, false), true);
  assert.equal(await store.claim("a", "two", 200, false), false);
  assert.equal(await store.release("a", "two"), false);
  assert.equal(await store.claim("a", "two", 200, true), true);
  assert.equal(await store.touch("a", "one", 200), false);
  await sleep(120);
  assert.equal(await store.touch("a", "two", 200), true);
  await sleep(120);
  assert.equal(await store.claim("a", "three", 200, false), false);
  await sleep(120);
  assert.equal(await store.touch("a", "two", 200), false);
  assert.equal(await store.claim("a", "three", 200, false), true);
  assert.equal(await store.release("a", "three"), true);
  const result = await Promise.all([store.claim("a", "one", 200, false), store.claim("a", "two", 200, false)]);
  assert.equal(result.filter(Boolean).length, 1);
  await store.release("a", result[0] ? "one" : "two");
}
test("kho phiên trong bộ nhớ đảm bảo TTL và quyền sở hữu", async () => checkStore(new MemorySessionStore()));
test("kho phiên Redis đảm bảo TTL và quyền sở hữu", { skip: !process.env.TEST_REDIS_URL }, async () => {
  const redis = new Redis(process.env.TEST_REDIS_URL!, { maxRetriesPerRequest: 2 });
  const prefix = `test:${randomUUID()}:`;
  try { await checkStore(new RedisSessionStore(redis, prefix)); }
  finally { await redis.del(prefix + "a"); await redis.quit(); }
});


test("lỗi Redis theo cấu hình fail-open, fail-closed và tắt kiểm phiên", async () => {
  let failures = 0;
  const metrics = { observeSessionFailure: () => failures++, observeSessionLatency: () => {} };
  const broken = { eval: async () => { throw new Error("offline"); } };
  const open = new SessionService(broken as never, new ConfigService({ SESSION_FAIL_OPEN: true }), metrics as never);
  assert.equal(await open.touch("a", "one"), true);
  assert.equal(failures, 1);
  const closed = new SessionService(broken as never, new ConfigService({ SESSION_FAIL_OPEN: false }), metrics as never);
  await assert.rejects(closed.touch("a", "one"));
  assert.equal(failures, 2);
  const defaultClosed = new SessionService(broken as never, new ConfigService(), metrics as never);
  await assert.rejects(defaultClosed.touch("a", "one"));
  assert.equal(failures, 3);
  const disabled = new SessionService(broken as never, new ConfigService({ SINGLE_SESSION_ENABLED: false }), metrics as never);
  assert.equal(await disabled.touch("a", "one"), true);
  assert.equal(failures, 3);
});

test("kiểm tra thụ động không gia hạn; hoạt động ở giây 179 gia hạn nhưng sau hạn không thể hồi sinh", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000000 });
  const store = new MemorySessionStore();
  await store.claim("u","s",180000,false);
  for (const delta of [149000,1000,29000]) {
    t.mock.timers.tick(delta);
    assert.equal(await store.remaining("u","s"),1180000-Date.now());
  }
  assert.equal(await store.remaining("u","s",180000),180000);
  t.mock.timers.tick(180000);
  assert.equal(await store.remaining("u","s",180000),0);
  await store.claim("u","new",180000,true);
  assert.equal(await store.remaining("u","s",180000),-1);
  await store.release("u","new");
});

test("hai backend Redis kiểm cùng một phiên, không cấp lại khi TTL đã hết", { skip: !process.env.TEST_REDIS_URL }, async () => {
  const a = new Redis(process.env.TEST_REDIS_URL!), b = new Redis(process.env.TEST_REDIS_URL!);
  const prefix = "test:"+randomUUID()+":";
  const first = new RedisSessionStore(a,prefix), second = new RedisSessionStore(b,prefix);
  try {
    await first.claim("u","s",10000,false);
    assert.ok(await second.remaining("u","s")>0);
    await a.pexpire(prefix+"u",1);await sleep(25);
    assert.equal(await second.remaining("u","s",180000),0);
    assert.equal(await a.exists(prefix+"u"),0);
  } finally { await a.quit(); await b.quit(); }
});
