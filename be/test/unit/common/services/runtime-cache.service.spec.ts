import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { RuntimeCache } from "../../../../src/common/services/runtime-cache.service.js";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { Prisma } from "../../../../src/generated/prisma/client.js";
import { serializeApiValue } from "../../../../src/common/interceptors/api-serialization.interceptor.js";
import { encodeCacheValue, decodeCacheValue } from "../../../../src/common/services/runtime-cache.codec.js";

test("cache gộp request đồng thời, xóa dữ liệu sau invalidation và không cache lỗi", async () => {
  const cache = new RuntimeCache(new ConfigService());
  let reads = 0;
  const read = async () => ++reads;
  assert.deepEqual(await Promise.all(Array.from({ length: 10 }, () => cache.remember("key", 5000, read))), Array(10).fill(1));
  cache.invalidate();
  assert.equal(await cache.remember("key", 5000, read), 2);
  await assert.rejects(cache.remember("error", 5000, async () => { throw new Error("db unavailable"); }));
  assert.equal(await cache.remember("error", 5000, read), 3);
  assert.equal(await cache.remember("key", 0, read), 4);
});

test("cache hết TTL, TTL âm bỏ qua và giữ lỗi ngoài cache", async () => {
  const cache = new RuntimeCache(new ConfigService());
  let reads = 0;
  const read = async () => ++reads;
  assert.equal(await cache.remember("ttl", 25, read), 1);
  await sleep(40);
  assert.equal(await cache.remember("ttl", 25, read), 2);
  assert.equal(await cache.remember("ttl", -1, read), 3);
});

test("codec giữ Decimal/Date/BigInt và không nhầm đối tượng có trường kiểu", () => {
  const original = { amount: new Prisma.Decimal("12.345"), at: new Date("2026-11-29T01:02:03Z"), large: 9007199254740993n, missing: undefined, array: [null, { $type: "date", value: "unchanged" }] };
  const cached = decodeCacheValue(encodeCacheValue(original)) as typeof original;
  assert.ok(cached.at instanceof Date);
  assert.ok(Prisma.Decimal.isDecimal(cached.amount));
  assert.equal(cached.amount.plus(1).toString(), "13.345");
  assert.equal(JSON.stringify(serializeApiValue(cached)), JSON.stringify(serializeApiValue(original)));
});

test("Redis lỗi bỏ qua cả L1 và đọc DB, không cache lỗi kho", async () => {
  let down = false; let reads = 0;
  const redis = { mget: async () => { if (down) throw new Error("offline"); return [null, null]; }, get: async () => null, set: async () => "OK", eval: async () => 1 };
  const cache = new RuntimeCache(new ConfigService(), redis as never);
  const read = async () => ++reads;
  assert.equal(await cache.remember("auth:user", 10000, read), 1);
  down = true;
  assert.equal(await cache.remember("auth:user", 10000, read), 2);
  assert.equal(await cache.remember("auth:user", 10000, read), 3);
});

test("Redis L1/L2, gộp 50 request giữa hai instance, version, TTL và lỗi read", { skip: !process.env.TEST_REDIS_URL }, async () => {
  // keyPrefix giới hạn toàn bộ key của test, kể cả version và lease, không quét key dùng chung.
  const prefix = `test:${randomUUID()}:`;
  const redis = new Redis(process.env.TEST_REDIS_URL!, { keyPrefix: prefix, maxRetriesPerRequest: 2 });
  await new Promise<void>(resolve => redis.once("ready", resolve));
  const first = new RuntimeCache(new ConfigService(), redis);
  const second = new RuntimeCache(new ConfigService(), redis);
  const namespace = "auth:user";
  const keys = new Set<string>();
  let reads = 0;
  const read = async () => { reads++; await sleep(50); return { amount: new Prisma.Decimal("12.345"), at: new Date("2026-11-29Z") }; };
  try {
    const values = await Promise.all(Array.from({ length: 50 }, (_, i) => (i % 2 ? first : second).remember(namespace, 5000, read)));
    assert.equal(reads, 1);
    const expected = JSON.stringify(serializeApiValue(values[0]));
    assert.ok(values.every(value => JSON.stringify(serializeApiValue(value)) === expected));
    await first.remember(namespace, 5000, read); assert.equal(reads, 1);
    await sleep(1550);
    const l2 = await second.remember(namespace, 5000, read);
    assert.equal(reads, 1); assert.ok(l2.at instanceof Date); assert.ok(Prisma.Decimal.isDecimal(l2.amount));
    await first.invalidateUser("user");
    await second.remember(namespace, 5000, read); assert.equal(reads, 2);
    await assert.rejects(first.remember("auth:error", 5000, async () => { throw new Error("DB lỗi"); }));
    assert.equal(await second.remember("auth:error", 5000, async () => "phục hồi"), "phục hồi");
    let ttlReads = 0;
    assert.equal(await first.remember("auth:ttl", 1000, async () => ++ttlReads), 1);
    await sleep(300);
    assert.equal(await second.remember("auth:ttl", 1000, async () => ++ttlReads), 1);
    await sleep(750);
    assert.equal(await second.remember("auth:ttl", 1000, async () => ++ttlReads), 2, "L1 không được kéo dài hạn L2");
  } finally {
    // Các version/payload hữu hạn của test được xóa tường minh; không SCAN/KEYS.
    for (const id of ["user", "error", "ttl"]) {
      keys.add(`ver:ns:{auth:${id}}`);
      for (const version of ["0.0", "0.1"]) {
        keys.add(`ns:{auth:${id}}:v${version}:auth:${id}`);
        keys.add(`lock:ns:{auth:${id}}:v${version}:auth:${id}`);
      }
    }
    await redis.del(...keys);
    first.onModuleDestroy(); second.onModuleDestroy();
    await redis.quit();
  }
});

test("invalidation trong lúc query đang chạy không đưa snapshot cũ trở lại cache", async () => {
  const cache = new RuntimeCache(new ConfigService());
  let resolve!: (value: string) => void;
  const pending = cache.remember("key", 5000, () => new Promise<string>((done) => { resolve = done; }));
  await Promise.resolve();
  cache.invalidate();
  resolve("old");
  assert.equal(await pending, "old");
  assert.equal(await cache.remember("key", 5000, async () => "new"), "new");
});
