import { randomUUID } from "node:crypto";
import process from "node:process";
import assert from "node:assert/strict";
import { URL } from "node:url";
import { resolve } from "node:path";
import { PrismaClient } from "../dist/generated/prisma/client.js";
import { PrismaPg } from "@prisma/adapter-pg";
import bcrypt from "bcrypt";
import fs from "node:fs";
const url = new URL(process.env.DATABASE_URL);
assert(
  process.env.NODE_ENV === "test" &&
    url.host === "127.0.0.1:55497" &&
    url.pathname === "/seminar_load_test_nine" &&
    process.env.LOAD_TEST_DATABASE_URL === process.env.DATABASE_URL,
);
assert.equal(resolve(process.env.LOAD_TEST_FIXTURE_PATH), resolve("be/.tmp/nine/users.json"));
assert(!fs.existsSync(process.env.LOAD_TEST_FIXTURE_PATH));
process.env.LOAD_TEST_MODE = "mixed";
process.env.LOAD_TEST_USERS = "12";
process.env.LOAD_TEST_CRITERIA = "30";
delete process.env.LOAD_TEST_REDIS_URL;
await import("./load-test-fixture.mjs");
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const pass = randomUUID();
const fixture = JSON.parse(fs.readFileSync(process.env.LOAD_TEST_FIXTURE_PATH));
const identities = [...fixture.admins, ...fixture.units].map((i) => i.userId);
await db.user.updateMany({ where: { id: { in: identities } }, data: { passwordHash: await bcrypt.hash(pass, 12) } });
const p = await db.evaluationPeriod.findFirst({ where: { year: 2099 } });
await db.evaluationPeriod.update({ where: { id: p.id }, data: { name: "Kỳ tự chấm 2099" } });
const uuid = () => randomUUID(),
  periodId = uuid();
await db.$transaction(async (tx) => {
  await tx.evaluationPeriod.create({ data: { ...p, id: periodId, year: 2098, name: "Kỳ thẩm định 2098" } });
  const list = await tx.criterion.findMany({ where: { periodId: p.id, parentId: { not: null } } });
  const cs = list.map((c) => ({ ...c, id: uuid(), parentId: null, periodId }));
  await tx.criterion.createMany({ data: cs });
  const thresholds = await tx.ratingThreshold.findMany({ where: { periodId: p.id } });
  await tx.ratingThreshold.createMany({ data: thresholds.map((t) => ({ ...t, id: uuid(), periodId })) });
  for (const u of await tx.unit.findMany()) {
    const id = uuid(),
      now = new Date();
    await tx.evaluation.create({ data: { id, periodId, unitId: u.id, status: "DRAFT", createdAt: now, updatedAt: now } });
    await tx.criterionScore.createMany({
      data: cs.map((c) => ({
        id: uuid(),
        evaluationId: id,
        criterionId: c.id,
        selfScore: c.maxScore,
        selfNote: "Nội dung tự chấm",
        createdAt: now,
        updatedAt: now,
      })),
    });
    await tx.evaluation.update({ where: { id }, data: { status: "PENDING_REVIEW", submittedAt: now } });
  }
  await tx.evaluationPeriod.update({ where: { id: periodId }, data: { phase: "FIRST_REVIEW" } });
});
fs.writeFileSync(process.env.LOAD_TEST_FIXTURE_PATH, JSON.stringify({ pass }), { mode: 0o600 });
await db.$disconnect();
