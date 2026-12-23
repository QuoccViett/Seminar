import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { fileURLToPath, URL } from "node:url";
import process from "node:process";
import { dirname, resolve } from "node:path";
import bcrypt from "bcrypt";
import Redis from "ioredis";
import { JwtService } from "@nestjs/jwt";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../dist/generated/prisma/client.js";

// Chỉ DB local riêng, không đọc DATABASE_URL hoặc .env của ứng dụng đang dùng.
const url = new URL(process.env.LOAD_TEST_DATABASE_URL ?? "http://missing");
assert.ok(process.env.NODE_ENV === "test" && ["localhost", "127.0.0.1"].includes(url.hostname)
  && ["postgres:", "postgresql:"].includes(url.protocol) && /^\/seminar_load_test(?:_[a-z0-9_]+)?$/.test(url.pathname), "Cần NODE_ENV=test và LOAD_TEST_DATABASE_URL trỏ DB local seminar_load_test[_hậu_tố] riêng");
const file = resolve(process.env.LOAD_TEST_FIXTURE_PATH ?? fileURLToPath(new URL("../.tmp/load-test/users.json", import.meta.url)));
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href, options: "-c timezone=UTC" }) });

try {
  if (process.argv.includes("--verify")) {
    const fixture = JSON.parse(await readFile(file, "utf8"));
    if (["A","B","C","D"].includes(fixture.mode)) {
      const { verifyBurst } = await import("./verify-burst.mjs");
      const result = await verifyBurst(db, fixture);
      await writeFile(process.env.LOAD_TEST_INTEGRITY_PATH, JSON.stringify(result));
      if (!result.passed) process.exitCode = 1;
    } else {
    const scores = await db.criterionScore.findMany({ where: { criterionId: fixture.criterionId }, include: { evaluation: { select: { unitId: true, status: true } } } });
    const valid = scores.filter((score) => score.evaluation.status === (fixture.mode === "deadline" ? "PENDING_REVIEW" : "DRAFT") && score.selfScore?.gte(1) && score.selfScore?.lte(60)
      && score.selfNote?.startsWith(`LOAD:${fixture.runId}:${score.evaluation.unitId}:`));
    const passed = scores.length === fixture.units.length && valid.length === fixture.units.length;
    const result = { checkedAt: new Date().toISOString(), expectedUsers: fixture.units.length, savedCorrectly: valid.length, passed };
    const integrityFile = resolve(process.env.LOAD_TEST_INTEGRITY_PATH ?? fileURLToPath(new URL("../.tmp/load-test/integrity.json", import.meta.url)));
    await mkdir(dirname(integrityFile), { recursive: true });
    await writeFile(integrityFile, JSON.stringify(result, null, 2));
    process.stdout.write(`${JSON.stringify(result)}\n`);
    if (!passed) process.exitCode = 1;
    }
  } else {
    const count = Number(process.env.LOAD_TEST_USERS ?? 1000);
    const leafCount = Number(process.env.LOAD_TEST_CRITERIA ?? 30);
    const mode = process.env.LOAD_TEST_MODE ?? "mixed";
    assert.ok(Number.isInteger(leafCount) && leafCount >= 2 && leafCount <= 100, "LOAD_TEST_CRITERIA phải từ 2 đến 100");
    assert.ok(["mixed", "browse", "deadline", "review", "phase", "credentials", "A", "B", "C", "D"].includes(mode), "LOAD_TEST_MODE không hợp lệ");
    assert.ok(Number.isInteger(count) && count >= 1 && count <= 1000, "LOAD_TEST_USERS phải từ 1 đến 1000");
    assert.ok((process.env.JWT_SECRET?.length ?? 0) >= 32, "Cần JWT_SECRET test riêng giống backend kiểm tải");
    const baseUrl = process.env.LOAD_TEST_BASE_URL ?? "http://127.0.0.1:3001";
    const base = new URL(baseUrl);
    assert.ok((["127.0.0.1", "localhost"].includes(base.hostname) || process.env.LOAD_TEST_ALLOW_REMOTE === "true") && ["http:", "https:"].includes(base.protocol) && base.origin === baseUrl, "Backend ngoài loopback cần LOAD_TEST_ALLOW_REMOTE=true và origin staging chính xác");
    let exists = true;
    try { await access(file); } catch (error) { if (error.code === "ENOENT") exists = false; else throw error; }
    assert.ok(!exists, "Fixture đã tồn tại; dùng DB mới và lưu riêng kết quả lượt cũ trước khi tạo lại");
    assert.equal(await db.user.count(), 0, "Từ chối seed DB đã có tài khoản");
    assert.equal(await db.unit.count(), 0, "Từ chối seed DB đã có đơn vị");
    assert.equal(await db.evaluationPeriod.count(), 0, "Từ chối seed DB đã có kỳ");
    const now = new Date(); const runId = randomUUID(); const adminId = randomUUID();
    const periodId = randomUUID(); const parentId = randomUUID(); const criterionId = randomUUID();
    const smallScore = Math.floor(4000 / (leafCount - 1)) / 100;
    const criteria = Array.from({ length: leafCount }, (_, index) => ({ id: index === 0 ? criterionId : randomUUID(), maxScore: index === 0 ? 60 : index === leafCount - 1 ? Number((40 - smallScore * (leafCount - 2)).toFixed(2)) : smallScore }));
    // Hash dùng cost runtime; bài đo này bắt đầu từ phiên đã xác thực, không đo login/bcrypt.
    const password = randomBytes(24).toString("base64url");
    const passwordHash = await bcrypt.hash(password, 12);
    if (/^[ABCD]$/.test(mode)) {
      assert.equal(leafCount, 30);
      assert.equal(base.hostname, "127.0.0.1");
      assert.equal(new URL(process.env.LOAD_TEST_REDIS_URL).hostname, "127.0.0.1");
    }
    const jwt = new JwtService({ secret: process.env.JWT_SECRET, signOptions: { algorithm: "HS256", issuer: process.env.JWT_ISSUER ?? "seminar", audience: process.env.JWT_AUDIENCE ?? "seminar-client", expiresIn: "2h" } });
    const units = Array.from({ length: count }, (_, index) => ({ unitId: randomUUID(), userId: randomUUID(), evaluationId: randomUUID(), sid: randomUUID(), probe: randomUUID(), index }));
    const admins = Array.from({ length: 20 }, (_, index) => ({ userId: index === 0 ? adminId : randomUUID(), sid: randomUUID(), probe: randomUUID(), index }));
    await db.$transaction(async (tx) => {
      await tx.user.createMany({ data: admins.map((admin) => ({ id: admin.userId, username: `load-admin-${runId}-${admin.index}`, fullName: "Admin kiểm tải", passwordHash, role: "ADMIN", mustChangePassword: false, createdAt: now, updatedAt: now })) });
      await tx.evaluationPeriod.create({ data: { id: periodId, year: 2099, name: `Kiểm tải ${runId}`, phase: "SELF_EVAL", maxTotalScore: 100, selfEvalStart: new Date(+now - 60_000), selfEvalDeadline: new Date(+now + 2 * 3_600_000), publishedAt: now, createdById: adminId, createdAt: now, updatedAt: now } });
      await tx.criterion.createMany({ data: [{ id: parentId, parentId: null, maxScore: 100 }, ...criteria.map((item) => ({ ...item, parentId }))].map((item, index) => ({ ...item, periodId, code: `C${index}`, name: `Tiêu chí ${index}`, sortOrder: index, evidenceRequired: false, createdAt: now, updatedAt: now })) });
      await tx.ratingThreshold.createMany({ data: [{ rating: "EXCELLENT", minPercent: 85, minExclusive: true }, { rating: "GOOD", minPercent: 65 }, { rating: "PASS", minPercent: 50 }, { rating: "FAIL", minPercent: 0 }].map((item) => ({ ...item, id: randomUUID(), periodId, label: item.rating })) });
      for (let offset = 0; offset < count; offset += 100) {
        const batch = units.slice(offset, offset + 100);
        await tx.unit.createMany({ data: batch.map((unit) => ({ id: unit.unitId, code: `LOAD-${unit.index}`, name: `Đơn vị kiểm tải ${unit.index}`, createdAt: now, updatedAt: now })) });
        await tx.user.createMany({ data: batch.map((unit) => ({ id: unit.userId, unitId: unit.unitId, username: `load-unit-${unit.index}`, fullName: `Người dùng ${unit.index}`, passwordHash, role: "UNIT", mustChangePassword: false, createdAt: now, updatedAt: now })) });
        await tx.evaluation.createMany({ data: batch.map((unit) => ({ id: unit.evaluationId, periodId, unitId: unit.unitId, status: "DRAFT", createdAt: now, updatedAt: now })) });
        await tx.criterionScore.createMany({ data: batch.flatMap((unit) => criteria.map((leaf) => ({ id: randomUUID(), evaluationId: unit.evaluationId, criterionId: leaf.id, ...(mode === "D" ? { selfScore: leaf.maxScore, selfNote: `READY:${runId}:${unit.index}` } : mode === "review" ? { selfScore: leaf.maxScore, selfNote: "Kiểm tải thẩm định" } : {}), createdAt: now, updatedAt: now }))) });
      }
      if (mode === "review") {
        await tx.evaluation.updateMany({ where: { periodId }, data: { status: "PENDING_REVIEW", submittedAt: now } });
        await tx.evaluationPeriod.update({ where: { id: periodId }, data: { phase: "FIRST_REVIEW" } });
      }
    }, { timeout: 120_000 });
    if (process.env.LOAD_TEST_REDIS_URL && mode !== "A") {
      const redis = new Redis(process.env.LOAD_TEST_REDIS_URL, { enableOfflineQueue: false, maxRetriesPerRequest: 2 });
      redis.on("error", () => {});
      try {
        await new Promise((resolve, reject) => { if (redis.status === "ready") resolve(); else { redis.once("ready", resolve); redis.once("error", reject); } });
        const pipeline = redis.pipeline();
        // Tuổi phiên không hoạt động khác hạn chữ ký JWT; chỉ thao tác chủ động làm mới TTL.
        for (const identity of [...admins, ...units]) pipeline.set(`sess:${identity.userId}`, identity.sid, "EX", 180);
        const results = await pipeline.exec();
        if (!results || results.some(([error]) => error)) throw new Error("Không thể tạo phiên kiểm tải trong Redis");
      } finally { redis.disconnect(); }
    }
    const fixture = { ...(mode === "A" ? { password } : {}), runId, baseUrl, mode, criteria, createdAt: now.toISOString(), expiresAt: new Date(+now + 2 * 3_600_000).toISOString(), periodId, criterionId,
      admins: admins.map((admin) => ({ ...admin, token: jwt.sign({ sub: admin.userId, tokenUse: "access", ver: 0, sid: admin.sid }) })),
      units: units.map((unit) => ({ ...unit, token: mode === "A" ? undefined : jwt.sign({ sub: unit.userId, tokenUse: "access", ver: 0, sid: unit.sid }) })) };
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(fixture), { flag: "wx", mode: 0o600 });
    process.stdout.write(`Đã tạo ${count} danh tính test và fixture private. Phiên không thao tác tối đa 180 giây; không có provider ngoài.\n`);
  }
} finally {
  await db.$disconnect();
}
