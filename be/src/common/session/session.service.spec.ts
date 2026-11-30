import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { Redis } from "ioredis";
import { MemorySessionStore, RedisSessionStore, SessionService, type SessionStore } from "./session.service.js";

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
