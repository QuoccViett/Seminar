import bcrypt from "bcryptjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PrismaService } from "../../src/prisma/prisma.service.js";

type Request = (method: string, path: string, token?: string, body?: object) => Promise<{ status: number; body: unknown }>;

// Each case creates new UUIDs and a new period. Failures are injected only on this test's row.
export async function checkScoreBatch(
  prisma: PrismaService,
  request: Request,
  review: boolean,
  adminId: string,
  unitId: string,
  adminToken: string,
  unitToken: string,
) {
  assert.ok(["/vc09_test", "/vc12_test"].includes(new URL(process.env.DATABASE_URL!).pathname));
  for (const fault of ["none", "row", "audit", "commit"]) {
    const periodId = randomUUID(),
      id = randomUUID(),
      now = new Date();
    const year = await prisma.evaluationPeriod.aggregate({ _max: { year: true } });
    await prisma.evaluationPeriod.create({
      data: {
        id: periodId,
        year: (year._max.year ?? 2050) + 1,
        name: "Kiểm tra lô " + fault,
        phase: "SELF_EVAL",
        maxTotalScore: 300,
        publishedAt: now,
        selfEvalStart: new Date(+now - 60000),
        selfEvalDeadline: new Date(+now + 3600000),
        createdById: adminId,
        createdAt: now,
        updatedAt: now,
      },
    });
    const leaves = Array.from({ length: 30 }, (_, i) => ({
      id: randomUUID(),
      periodId,
      code: "C" + i,
      name: "Tiêu chí " + i,
      sortOrder: i,
      maxScore: 10,
      evidenceRequired: false,
      createdAt: now,
      updatedAt: now,
    }));
    await prisma.criterion.createMany({ data: leaves });
    await prisma.evaluation.create({ data: { id, unitId, periodId, status: "DRAFT", createdAt: now, updatedAt: now } });
    const scores = leaves.map((c) => ({
      id: randomUUID(),
      criterionId: c.id,
      evaluationId: id,
      selfScore: 0,
      createdAt: now,
      updatedAt: now,
    }));
    await prisma.criterionScore.createMany({ data: scores });
    if (review) {
      await prisma.evaluation.update({ where: { id }, data: { status: "PENDING_REVIEW", submittedAt: now } });
      await prisma.evaluationPeriod.update({ where: { id: periodId }, data: { phase: "FIRST_REVIEW" } });
    }
    const path = (review ? "admin/" : "") + "evaluations/" + id + "/scores/" + (review ? "review" : "self") + "-batch";
    const items = leaves.map((c) => ({
      criterionId: c.id,
      expectedUpdatedAt: now.toISOString(),
      ...(review ? { adminScore: 1, adminComment: "Đã kiểm tra" } : { selfScore: 1, selfNote: "Đã nhập" }),
    }));
    const send = async (entries: object[]) => {
      const response = await request("PUT", path, review ? adminToken : unitToken, { items: entries });
      return {
        status: response.status,
        results: (response.body as { results: { ok: boolean; criterionId: string; error?: { code: string } }[] }).results,
      };
    };
    if (review && fault === "none") {
      const accept = (body: object, token = adminToken) =>
        request("POST", "admin/evaluations/" + id + "/accept-selected", token, body);
      for (const body of [
        {},
        { criterionIds: [] },
        { criterionIds: [leaves[0].id, leaves[0].id] },
        { criterionIds: Array.from({ length: 101 }, () => randomUUID()) },
      ])
        assert.equal((await accept(body)).status, 400);
      assert.equal((await accept({ criterionIds: [leaves[0].id] }, unitToken)).status, 403);
      const foreign = await accept({ criterionIds: [randomUUID()] });
      assert.equal((foreign.body as { acceptedCount: number }).acceptedCount, 0);
    }
    const table = fault === "audit" ? "audit_logs" : "criterion_scores";
    const ref = fault === "audit" ? "NEW.entity_id" : "NEW.id::text";
    const provision =
      fault === "commit"
        ? "CONSTRAINT TRIGGER batch_fault AFTER UPDATE"
        : "TRIGGER batch_fault BEFORE " + (fault === "audit" ? "INSERT" : "UPDATE");
    if (fault !== "none") {
      await prisma.$executeRawUnsafe(
        `CREATE FUNCTION reject_batch_cell() RETURNS trigger AS $$ BEGIN IF ${ref} = '${scores[14].id}' THEN RAISE EXCEPTION 'test' USING ERRCODE='23514'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE ${provision} ON ${table} ${fault === "commit" ? "DEFERRABLE INITIALLY DEFERRED" : ""} FOR EACH ROW EXECUTE FUNCTION reject_batch_cell()`,
      );
    }
    const audit = () =>
      prisma.auditLog.count({
        where: { action: review ? "REVIEW_SCORE" : "SELF_SCORE", entityId: { in: scores.map((s) => s.id) } },
      });
    const updated = () =>
      prisma.criterionScore.count({ where: { evaluationId: id, ...(review ? { adminScore: 1 } : { selfScore: 1 }) } });
    try {
      const res = await send(items);
      if (fault === "commit") {
        assert.ok(res.status >= 400);
        assert.equal(await audit(), 0);
        assert.equal(await updated(), 0);
        continue;
      }
      assert.equal(res.status, 200);
      assert.deepEqual(
        res.results.map((r) => r.criterionId),
        leaves.map((c) => c.id),
      );
      const n = fault === "none" ? 30 : 29;
      assert.equal(res.results.filter((r) => r.ok).length, n);
      assert.equal(await updated(), n);
      assert.equal(await audit(), n);
      if (n === 29) assert.equal(res.results[14].ok, false);
    } finally {
      if (fault !== "none") {
        await prisma.$executeRawUnsafe(`DROP TRIGGER batch_fault ON ${table}`);
        await prisma.$executeRawUnsafe("DROP FUNCTION reject_batch_cell()");
      }
    }
    if (fault !== "none") {
      assert.ok((await send([items[14]])).results[0].ok);
      assert.equal(await updated(), 30);
      assert.equal(await audit(), 30);
    }
    const stale = await send([items[0]]);
    assert.equal(stale.results[0].error?.code, "SCORE_CHANGED");
    assert.equal((await send([items[0], items[0]])).status, 400);
    assert.equal(await audit(), 30);
    if (fault === "none") {
      let competitor = unitToken;
      if (review) {
        const username = "race-" + randomUUID(), password = randomUUID();
        await prisma.user.create({data:{
          id:randomUUID(),username, passwordHash:await bcrypt.hash(password,4),role:"ADMIN",fullName:"Kiểm cạnh tranh",
          mustChangePassword:false,createdAt:now,updatedAt:now,
        }});
        const login = await request("POST","auth/login",undefined,{username,password});
        assert.equal(login.status,200);
        competitor = (login.body as {accessToken:string}).accessToken;
        const accepted = await request("POST", "admin/evaluations/" + id + "/accept-selected",adminToken,{criterionIds:[leaves[0].id]});
        assert.equal((accepted.body as {acceptedCount:number}).acceptedCount,0);
      }
      const last = await prisma.criterionScore.findUniqueOrThrow({where:{id:scores[0].id}});
      const attempts = await Promise.all([2,3].map(async (value,index)=>{
        const item = { ...items[0], expectedUpdatedAt:last.updatedAt.toISOString(),
          ...(review ? {adminScore:value} : {selfScore:value}) };
        const token = index ? competitor : review ? adminToken : unitToken;
        const response=await request("PUT",path,token,{items:[item]});
        assert.equal(response.status,200);
        return (response.body as {results:{ok:boolean;error?:{code:string}}[]}).results[0];
      }));
      assert.equal(attempts.filter(r=>r.ok).length,1);
      assert.equal(attempts.find(r=>!r.ok)?.error?.code,"SCORE_CHANGED");
      assert.equal(await audit(),31);
    }
  }
}
