import "dotenv/config";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import bcrypt from "bcrypt";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { captureSupplementBaseline } from "../src/modules/evaluations/review-policy.js";
import { seedAssets } from "./seed-assets.js";
import { dashboardCriteria, dashboardProfiles, dashboardScores, dashboardThresholds } from "./dashboard-demo-data.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.SEED_DASHBOARD_ENABLED !== "true" || process.env.NODE_ENV === "production") {
  throw new Error("Chỉ tạo demo khi SEED_DASHBOARD_ENABLED=true và DATABASE_URL được cấu hình ngoài production.");
}
if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(connectionString).hostname)) throw new Error("Demo dashboard chỉ được ghi vào PostgreSQL local.");
if (process.env.STORAGE_PROVIDER === "supabase") throw new Error("Demo dashboard chỉ dùng kho minh chứng local.");

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString, options: "-c timezone=UTC" }) });
const demoId = "d3150000-0000-4000-8000-000000000001";
const credentialsFile = resolve(process.env.DASHBOARD_DEMO_CREDENTIALS_FILE ?? ".tmp/dashboard-demo/credentials.json");
const labels: Record<string, string> = { DRAFT: "Đang tự chấm", PENDING_REVIEW: "Chờ duyệt", SUPPLEMENT_REQUESTED: "Được yêu cầu bổ sung", SUPPLEMENT_SUBMITTED: "Đã nộp bổ sung", SUPPLEMENT_EXPIRED: "Đã hết hạn bổ sung", FINALIZED: "Đã chốt" };

async function seed() {
  if (await prisma.evaluationPeriod.findUnique({ where: { id: demoId } })) {
    console.info("Đợt Demo dashboard 15 đơn vị đã tồn tại; giữ nguyên dữ liệu đã tạo.");
    return;
  }
  const assets = await seedAssets();
  const adminUsername = process.env.SEED_ADMIN_USERNAME ?? "admin";
  const existingAdmin = await prisma.user.findUnique({ where: { username: adminUsername } });
  if (existingAdmin && (existingAdmin.role !== "ADMIN" || !existingAdmin.isActive)) throw new Error("Tài khoản quản trị demo không hợp lệ.");
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? randomBytes(18).toString("base64url");
  const adminHash = existingAdmin ? null : await bcrypt.hash(adminPassword, 12);
  const unitPassword = "12345678";
  const unitHash = await bcrypt.hash(unitPassword, 12);
  const credentials: { username: string; password: string }[] = existingAdmin ? [] : [{ username: adminUsername, password: adminPassword }];
  // Ghi credential private trước transaction; lỗi filesystem không để lại tài khoản thiếu mật khẩu.
  await mkdir(dirname(credentialsFile), { recursive: true });
  await writeFile(credentialsFile, JSON.stringify([...credentials, ...dashboardProfiles.map((_, index) => ({ username: `demo.dashboard.${String(index + 1).padStart(2, "0")}`, password: unitPassword }))], null, 2), { mode: 0o600, flag: "wx" });

  const createdFiles: string[] = [];
  const result = await prisma.$transaction(async (tx) => {
    const [clock] = await tx.$queryRaw<{ now: Date }[]>`SELECT statement_timestamp() AT TIME ZONE 'UTC' AS now`;
    const now = clock!.now;
    const before = (minutes: number) => new Date(+now - minutes * 60_000);
    const after = (minutes: number) => new Date(+now + minutes * 60_000);
    const admin = existingAdmin ?? await tx.user.create({ data: { id: randomUUID(), username: adminUsername, passwordHash: adminHash!, fullName: "Quản trị viên demo dashboard", role: "ADMIN", mustChangePassword: true, createdAt: now, updatedAt: now } });
    // Mỗi năm chỉ một kỳ: chọn năm trống, không thay kỳ đã có trong hệ thống.
    let year = now.getUTCFullYear();
    while (await tx.evaluationPeriod.findUnique({ where: { year } })) year += 1;
    const period = await tx.evaluationPeriod.create({ data: { id: demoId, year, name: "Demo dashboard · 15 đơn vị · 300 điểm", phase: "SELF_EVAL", criteriaMode: "FLAT_300", maxTotalScore: 300, publishedAt: before(2880), selfEvalStart: before(1440), selfEvalDeadline: after(120), createdById: admin.id, createdAt: now, updatedAt: now } });
    await tx.ratingThreshold.createMany({ data: dashboardThresholds.map((threshold) => ({ ...threshold, id: randomUUID(), periodId: period.id })) });
    const criteria = dashboardCriteria.map((criterion) => ({ ...criterion, id: randomUUID(), periodId: period.id, parentId: null, description: `Đánh giá kết quả ${criterion.name.toLocaleLowerCase("vi-VN")} trong kỳ.`, evidenceRequirement: "Diễn giải kết quả, đính kèm báo cáo hoặc đường dẫn minh chứng nếu có.", evidenceRequired: false, createdAt: now, updatedAt: now }));
    await tx.criterion.createMany({ data: criteria });

    for (const [index, profile] of dashboardProfiles.entries()) {
      const suffix = String(index + 1).padStart(2, "0");
      const username = `demo.dashboard.${suffix}`;
      const unit = await tx.unit.create({ data: { id: randomUUID(), code: `DEMO-DASH-${suffix}`, name: `Đơn vị mẫu ${suffix} — ${["Khối tham mưu", "Khối nghiệp vụ", "Cơ sở trực thuộc"][index % 3]}`, unitType: "DON_VI_TRUC_THUOC", sortOrder: index + 1, createdAt: now, updatedAt: now } });
      const user = await tx.user.create({ data: { id: randomUUID(), username, passwordHash: unitHash, fullName: `Phụ trách ${unit.name}`, role: "UNIT", unitId: unit.id, mustChangePassword: true, createdAt: now, updatedAt: now } });
      const evaluation = await tx.evaluation.create({ data: { id: randomUUID(), periodId: period.id, unitId: unit.id, status: "DRAFT", createdAt: now, updatedAt: now } });
      const scores = dashboardScores(profile.percent);
      const submitted = profile.status !== "DRAFT";
      const supplemental = profile.status.startsWith("SUPPLEMENT_");
      const fullyReviewed = profile.status === "FINALIZED" || supplemental || index === 11;
      const scoreIds: string[] = [];
      for (const [criterionIndex, criterion] of criteria.entries()) {
        const id = randomUUID(); scoreIds.push(id);
        const adminScore = scores[criterionIndex]!;
        const selfScore = Math.min(criterion.maxScore, Math.round((adminScore + ((index + criterionIndex) % 4) * 0.25) * 100) / 100);
        await tx.criterionScore.create({ data: { id, evaluationId: evaluation.id, criterionId: criterion.id, selfScore, selfNote: `<p>Đã triển khai <strong>${criterion.name.toLocaleLowerCase("vi-VN")}</strong>; kết quả và tiến độ được tổng hợp trong báo cáo của ${unit.name}.</p>`, createdAt: now, updatedAt: now } });
        if (criterionIndex % 5 === 0) {
          const asset = assets[(index + criterionIndex) % assets.length]!;
          const evidenceId = randomUUID();
          const storagePath = `final/${evaluation.id}/${evidenceId}`;
          const path = resolve(process.env.STORAGE_LOCAL_DIR ?? ".private-storage", storagePath);
          await mkdir(dirname(path), { recursive: true });
          await writeFile(path, asset.bytes, { mode: 0o600 }); createdFiles.push(path);
          await tx.evidence.create({ data: { id: evidenceId, criterionScoreId: id, uploaderId: user.id, kind: "FILE", round: "INITIAL", fileName: `bao-cao-${suffix}-${criterion.code}.${asset.extension}`, mimeType: asset.mime, sizeBytes: BigInt(asset.bytes.length), storagePath, description: "Minh chứng minh họa do hệ thống demo tạo.", previewStatus: asset.extension === "docx" ? "NOT_REQUIRED" : "READY", createdAt: now } });
        }
      }
      if (submitted) await tx.evaluation.update({ where: { id: evaluation.id }, data: { status: "PENDING_REVIEW", submittedAt: before(60), firstReviewedAt: fullyReviewed ? before(45) : null } });
      if (submitted) for (const [criterionIndex, id] of scoreIds.entries()) {
        if (!fullyReviewed && criterionIndex >= 12) continue;
        const score = await tx.criterionScore.findUniqueOrThrow({ where: { id } });
        await tx.criterionScore.update({ where: { id }, data: { adminScore: scores[criterionIndex]!, adminComment: Number(score.selfScore) > scores[criterionIndex]! ? "Minh chứng mới đáp ứng một phần yêu cầu; điều chỉnh theo kết quả thẩm định." : "Đã đối chiếu, thống nhất với điểm tự chấm.", reviewedById: admin.id, reviewedAt: before(45) } });
      }
      if (profile.status === "FINALIZED") {
        const [total] = await tx.$queryRaw<{ current_total: number; current_percent: number; suggested_rating: string }[]>`SELECT current_total, current_percent, suggested_rating FROM v_evaluation_totals WHERE evaluation_id = ${evaluation.id}::uuid`;
        await tx.evaluation.update({ where: { id: evaluation.id }, data: { status: "FINALIZED", finalizedById: admin.id, finalizedAt: before(30), finalScore: total!.current_total, finalPercent: total!.current_percent, finalRating: total!.suggested_rating } });
      }
      if (supplemental) {
        await tx.evaluationPeriod.update({ where: { id: period.id }, data: { phase: "SUPPLEMENT" } });
        const flagged = scoreIds.slice(0, 3);
        for (const id of flagged) {
          const score = await tx.criterionScore.findUniqueOrThrow({ where: { id }, include: { evidences: true } });
          await tx.criterionScore.update({ where: { id }, data: { needsSupplement: true, supplementNote: "Bổ sung kết quả thực hiện và làm rõ nội dung trong báo cáo.", supplementBaseline: captureSupplementBaseline(score, before(40)) } });
        }
        await tx.evaluation.update({ where: { id: evaluation.id }, data: { status: "SUPPLEMENT_REQUESTED", supplementRequestedAt: before(40), supplementStartAt: before(35), supplementDeadline: after(2880) } });
        if (profile.status === "SUPPLEMENT_SUBMITTED") {
          for (const id of flagged) await tx.criterionScore.update({ where: { id }, data: { selfNote: "<p>Đã bổ sung kết quả chi tiết, số liệu và giải trình theo yêu cầu thẩm định.</p>" } });
          await tx.evaluation.update({ where: { id: evaluation.id }, data: { status: profile.status, supplementSubmittedAt: now } });
        } else if (profile.status === "SUPPLEMENT_EXPIRED") {
          await tx.evaluation.update({ where: { id: evaluation.id }, data: { status: profile.status, supplementStartAt: before(35), supplementDeadline: before(1) } });
        }
        await tx.evaluationPeriod.update({ where: { id: period.id }, data: { phase: "SELF_EVAL" } });
      }
      const history = [{ fromStatus: null, toStatus: "DRAFT", actorId: user.id, createdAt: before(90) }, ...(submitted ? [{ fromStatus: "DRAFT", toStatus: "PENDING_REVIEW", actorId: user.id, createdAt: before(60) }] : []), ...(supplemental ? [{ fromStatus: "PENDING_REVIEW", toStatus: "SUPPLEMENT_REQUESTED", actorId: admin.id, createdAt: before(40) }] : []), ...(!["DRAFT", "PENDING_REVIEW", "SUPPLEMENT_REQUESTED"].includes(profile.status) ? [{ fromStatus: supplemental ? "SUPPLEMENT_REQUESTED" : "PENDING_REVIEW", toStatus: profile.status, actorId: profile.status === "SUPPLEMENT_SUBMITTED" ? user.id : admin.id, createdAt: profile.status === "FINALIZED" ? before(30) : now }] : [])];
      await tx.statusHistory.createMany({ data: history.map((item) => ({ ...item, id: randomUUID(), evaluationId: evaluation.id, comment: `Dữ liệu mẫu: ${labels[item.toStatus]}.` })) });
      if (submitted) await tx.evaluationFeedback.create({ data: { id: randomUUID(), evaluationId: evaluation.id, authorId: admin.id, type: supplemental ? "SUPPLEMENT_REQUEST" : "GENERAL", content: supplemental ? "Đề nghị bổ sung các tiêu chí đã đánh dấu để hoàn thiện hồ sơ." : "Đã tiếp nhận và đối chiếu hồ sơ theo thang điểm của kỳ.", createdAt: now } });
    }
    // Giữ kỳ cho phép kiểm tra cả hồ sơ chưa thẩm định và hồ sơ bổ sung.
    await tx.evaluationPeriod.update({ where: { id: period.id }, data: { phase: "SUPPLEMENT" } });
    await tx.auditLog.create({ data: { id: randomUUID(), actorId: admin.id, action: "SEED_DASHBOARD_DEMO", entity: "EvaluationPeriod", entityId: period.id, after: { units: 15, criteria: 30, maxTotalScore: 300 }, createdAt: now } });
    return { periodId: period.id, year, units: 15, criteria: 30, scores: 450, evidenceFiles: createdFiles.length };
  }, { maxWait: 10_000, timeout: 120_000 }).catch(async (error: unknown) => {
    await Promise.allSettled([...createdFiles.map((path) => unlink(path)), unlink(credentialsFile)]);
    throw error;
  });
  console.info("Đã tạo đợt Demo dashboard:", result);
  console.info("Thông tin đăng nhập mới được lưu trong tệp credentials private; tài khoản bắt buộc đổi mật khẩu lần đầu.");
}

try { await seed(); }
catch (error) {
  console.error("Không thể tạo demo dashboard:", error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]") : "Lỗi cấu hình hoặc dữ liệu.");
  process.exitCode = 1;
} finally { await prisma.$disconnect(); }
