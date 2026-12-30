import "dotenv/config";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../src/generated/prisma/client.js";
import { DashboardService } from "../../../src/modules/dashboard/dashboard.service.js";
import { dashboardProfiles } from "../../../prisma/dashboard-demo-data.js";

/** Kiểm DB demo đã seed; mặc định bỏ qua, không tạo/reset DB hoặc gửi thông báo. */
test("demo 15 đơn vị khớp điểm lá, xếp loại, phân trang và mọi tổng hợp dashboard", { skip: process.env.DASHBOARD_DEMO_VERIFY !== "true" }, async () => {
  const connectionString = process.env.DATABASE_URL!;
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(connectionString).hostname));
  assert.notEqual(process.env.NODE_ENV, "production");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString, options: "-c timezone=UTC" }) });
  const periodId = "d3150000-0000-4000-8000-000000000001";
  const service = new DashboardService(prisma as never);
  try {
    const period = await prisma.evaluationPeriod.findUniqueOrThrow({ where: { id: periodId }, include: { criteria: true, evaluations: true } });
    assert.equal(period.criteria.length, 30);
    assert.equal(period.criteria.reduce((sum, item) => sum + Number(item.maxScore), 0), 300);
    assert.ok(period.criteria.every((item) => !item.parentId && Number(item.maxScore) >= 5 && Number(item.maxScore) <= 15));
    assert.equal(period.evaluations.length, 15);
    assert.equal(await prisma.criterionScore.count({ where: { evaluation: { periodId } } }), 450);
    assert.equal(await prisma.evidence.count({ where: { criterionScore: { evaluation: { periodId } } } }), 90);
    const scores = await prisma.criterionScore.findMany({ where: { evaluation: { periodId, status: "FINALIZED" } } });
    for (const evaluation of period.evaluations.filter((item) => item.status === "FINALIZED")) {
      const totalCents = scores.filter((score) => score.evaluationId === evaluation.id).reduce((sum, score) => sum + Math.round(Number(score.adminScore) * 100), 0);
      assert.equal(totalCents, Math.round(Number(evaluation.finalScore) * 100));
    }
    const actualPercents = period.evaluations.filter((item) => item.status === "FINALIZED").map((item) => Number(item.finalPercent)).sort((a, b) => a - b);
    assert.deepEqual(actualPercents, dashboardProfiles.filter((item) => item.status === "FINALIZED").map((item) => item.percent).sort((a, b) => a - b));
    const overview = await service.getOverview(periodId);
    assert.equal(overview.totalUnits, 15);
    assert.equal(overview.finalizedCount, 9);
    assert.equal(overview.finalizedProgressPercent, 60);
    assert.equal(overview.submittedCount + overview.notSubmittedCount + overview.supplementPendingCount, 15);
    assert.ok(Object.values(overview.statusCounts).every((count) => count > 0));
    const distribution = await service.getScoreDistribution(periodId);
    assert.deepEqual(distribution.buckets.map((bucket) => bucket.count), [2, 2, 3, 2]);
    assert.deepEqual(distribution.items.map((item) => [item.rating, item.count]), [["EXCELLENT", 2], ["GOOD", 3], ["PASS", 2], ["FAIL", 2]]);
    assert.deepEqual(distribution.items.map((item) => item.rangeLabel), ["Trên 85%", "Từ 65% đến 85%", "Từ 50% đến dưới 65%", "Dưới 50%"]);
    const first = await service.getLeaderboard(periodId, 10, 1);
    const second = await service.getLeaderboard(periodId, 10, 2);
    assert.equal(first.total, 15);
    assert.equal(first.items.length, 10);
    assert.equal(second.items.length, 5);
    assert.equal(new Set([...first.items, ...second.items].map((item) => item.evaluationId)).size, 15);
    const deductions = await service.getDeductions(periodId);
    assert.ok(deductions.items.length > 10);
    assert.ok(deductions.items.every((item) => item.unitsDeducted > 0 && item.totalPointsDeducted > 0));
    // Chạy lại seed không thay điểm, lịch hoặc audit đang có.
    const before = JSON.stringify({ period, scores, audit: await prisma.auditLog.count() });
    const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", "prisma/seed-dashboard.ts"], { env: { ...process.env, SEED_DASHBOARD_ENABLED: "true" }, timeout: 30000 });
    assert.match(stdout, /đã tồn tại/u);
    assert.equal(JSON.stringify({ period: await prisma.evaluationPeriod.findUniqueOrThrow({ where: { id: periodId }, include: { criteria: true, evaluations: true } }), scores: await prisma.criterionScore.findMany({ where: { evaluation: { periodId, status: "FINALIZED" } } }), audit: await prisma.auditLog.count() }), before);
  } finally { await prisma.$disconnect(); }
});
