import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Controller, Get, Global, Module, UseGuards } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { PrismaService } from "../../../../src/prisma/prisma.service.js";
import { MfaService } from "../../../../src/modules/auth/mfa.service.js";
import { CreateEvaluationPeriodDto } from "../../../../src/modules/evaluation-periods/dto/create-evaluation-period.dto.js";
import { UpdateEvaluationPeriodDto } from "../../../../src/modules/evaluation-periods/dto/update-evaluation-period.dto.js";
import { UpsertRatingThresholdDto } from "../../../../src/modules/evaluation-periods/dto/upsert-rating-threshold.dto.js";
import { CreateCriterionDto } from "../../../../src/modules/criteria/dto/create-criterion.dto.js";
import { UpdateCriterionDto } from "../../../../src/modules/criteria/dto/update-criterion.dto.js";
import { CreateUserDto } from "../../../../src/modules/users/dto/create-user.dto.js";
import { UpdateUserDto } from "../../../../src/modules/users/dto/update-user.dto.js";
import { CreateUnitDto } from "../../../../src/modules/units/dto/create-unit.dto.js";
import { UpdateUnitDto } from "../../../../src/modules/units/dto/update-unit.dto.js";
import { LoginDto } from "../../../../src/modules/auth/dto/login.dto.js";
import { ChangePasswordDto } from "../../../../src/modules/auth/dto/change-password.dto.js";
import { ReviewScoreDto } from "../../../../src/modules/evaluations/dto/review.dto.js";
import { QueryAuditLogDto } from "../../../../src/modules/audit-logs/dto/query-audit-log.dto.js";
import { validateStrongPassword } from "../../../../src/common/validators/input-rules.js";
import { SessionService } from "../../../../src/common/session/session.service.js";
import { AdminFallbackModule } from "../../../../src/common/controllers/admin-fallback.controller.js";
import { JwtAuthGuard, RolesGuard } from "../../../../src/common/guards/jwt-auth.guard.js";
import { Roles } from "../../../../src/common/decorators/roles.decorator.js";
import { AllExceptionsFilter } from "../../../../src/common/filters/all-exceptions.filter.js";
import { LoginChallengeService } from "../../../../src/modules/auth/login-challenge.service.js";

async function dtoErrors<T extends object>(cls: new () => T, payload: Record<string, unknown>) {
  return validate(plainToInstance(cls, payload), { whitelist: true, forbidNonWhitelisted: true });
}

test("VAL-01 & VAL-02: chặn tên kỳ toàn dấu cách, emoji, HTML, năm ngoài 2000–2100 và tổng điểm lẻ/vượt trần", async () => {
  assert.equal((await dtoErrors(CreateEvaluationPeriodDto, { year: 2026, name: "Kỳ thi đua 2026", maxTotalScore: 300 })).length, 0);
  assert.ok((await dtoErrors(CreateEvaluationPeriodDto, { year: 9999, name: "Kỳ hợp lệ", maxTotalScore: 100 })).length > 0);
  assert.ok((await dtoErrors(CreateEvaluationPeriodDto, { year: 1999, name: "Kỳ hợp lệ", maxTotalScore: 100 })).length > 0);
  assert.ok((await dtoErrors(CreateEvaluationPeriodDto, { year: 2026, name: "Kỳ 😀 <script>alert(1)</script>", maxTotalScore: 100 })).length > 0);
  assert.ok((await dtoErrors(CreateEvaluationPeriodDto, { year: 2026, name: "Kỳ hợp lệ", maxTotalScore: 10.56 })).length > 0);
  assert.ok((await dtoErrors(CreateEvaluationPeriodDto, { year: 2026, name: "Kỳ hợp lệ", maxTotalScore: 999999 })).length > 0);
  assert.ok((await dtoErrors(CreateEvaluationPeriodDto, { year: 2026, name: "     ", maxTotalScore: 100 })).length > 0);
  assert.ok((await dtoErrors(UpdateEvaluationPeriodDto, { name: "     " })).length > 0);
  assert.ok((await dtoErrors(UpdateEvaluationPeriodDto, { year: 9999 })).length > 0);
});

test("VAL-03: chặn mã màu sai Hex, nhãn toàn dấu cách, quá 80 ký tự và chứa HTML/emoji", async () => {
  assert.equal((await dtoErrors(UpsertRatingThresholdDto, { rating: "EXCELLENT", label: "Xuất sắc", minPercent: 85, color: "#16a34a" })).length, 0);
  assert.ok((await dtoErrors(UpsertRatingThresholdDto, { rating: "EXCELLENT", label: "Xuất sắc", minPercent: 85, color: "not-a-color" })).length > 0);
  assert.ok((await dtoErrors(UpsertRatingThresholdDto, { rating: "GOOD", label: "a".repeat(300), minPercent: 65, color: "#2563eb" })).length > 0);
  assert.ok((await dtoErrors(UpsertRatingThresholdDto, { rating: "PASS", label: "<script>alert(1)</script>", minPercent: 50, color: "#d97706" })).length > 0);
  assert.ok((await dtoErrors(UpsertRatingThresholdDto, { rating: "FAIL", label: "   ", minPercent: 0 })).length > 0);
});

test("VAL-04 & VAL-05: chặn tiêu chí toàn dấu cách, thứ tự âm, mã 300 ký tự và tên chứa HTML/emoji", async () => {
  assert.equal((await dtoErrors(CreateCriterionDto, { code: "1.1", name: "Tiêu chí chuẩn", maxScore: 10, sortOrder: 0 })).length, 0);
  assert.ok((await dtoErrors(CreateCriterionDto, { code: "   ", name: "   ", description: "   ", evidenceRequirement: "   ", maxScore: 10, sortOrder: -1 })).length >= 4);
  assert.ok((await dtoErrors(UpdateCriterionDto, { code: "a".repeat(300) })).length > 0);
  assert.ok((await dtoErrors(UpdateCriterionDto, { name: "😀<script>alert(1)</script>" })).length > 0);
  assert.ok((await dtoErrors(UpdateCriterionDto, { sortOrder: -1 })).length > 0);
});

test("VAL-06, VAL-08 & ADM-03: chặn họ tên 1 ký tự/300 ký tự/HTML/emoji và SĐT sai 10 số hoặc toàn số 0", async () => {
  assert.equal((await dtoErrors(CreateUserDto, { username: "coso01", fullName: "Nguyễn Văn An", role: "UNIT", phone: "0901234567" })).length, 0);
  assert.ok((await dtoErrors(CreateUserDto, { username: " testqa_sp ", fullName: "Nguyễn Văn An", role: "ADMIN" })).length > 0);
  assert.ok((await dtoErrors(CreateUserDto, { username: "coso02", fullName: "a".repeat(300), role: "ADMIN" })).length > 0);
  assert.ok((await dtoErrors(CreateUserDto, { username: "coso02", fullName: "😀<script>alert(1)</script>", role: "ADMIN" })).length > 0);
  assert.ok((await dtoErrors(UpdateUserDto, { fullName: "a" })).length > 0);
  assert.ok((await dtoErrors(UpdateUserDto, { fullName: "a".repeat(200) })).length > 0);
  for (const badPhone of ["012345672", "000000000", "0000000000", "+84901234567", "09012345678"]) {
    assert.ok((await dtoErrors(UpdateUserDto, { phone: badPhone })).length > 0, `expected reject ${badPhone}`);
  }
});

test("VAL-07 & VAL-C02: chặn mã đơn vị có dấu cách hoặc ký tự đặc biệt và tên đơn vị chỉ gồm emoji/HTML", async () => {
  assert.equal((await dtoErrors(CreateUnitDto, { code: "QA_TEST-01", name: "Đơn vị kiểm thử" })).length, 0);
  assert.ok((await dtoErrors(CreateUnitDto, { code: " QA_TEST ", name: "Đơn vị kiểm thử" })).length > 0);
  assert.ok((await dtoErrors(CreateUnitDto, { code: "!@#$%^&*()", name: "Đơn vị kiểm thử" })).length > 0);
  assert.ok((await dtoErrors(CreateUnitDto, { code: "QA_TEST", name: "😀🔥" })).length > 0);
  assert.ok((await dtoErrors(UpdateUnitDto, { code: " QA_TEST ", name: "<script>alert(1)</script>" })).length >= 2);
});

test("VAL-09, VAL-C05 & SEC-L05: chặn dữ liệu đăng nhập bẩn và cưỡng chế chính sách mật khẩu mạnh không dấu cách", async () => {
  assert.equal((await dtoErrors(LoginDto, { username: "demo-admin1", password: "correct-password" })).length, 0);
  for (const badUsername of ["   ", " test @sgu.edu.vn ", "user name", "abc@", "nguyễn văn a", "' OR '1'='1", "<script>alert(1)</script>"]) {
    assert.ok((await dtoErrors(LoginDto, { username: badUsername, password: "correct-password" })).length > 0, `expected reject ${badUsername}`);
  }
  for (const badPass of ["      ", "1", "123"]) {
    assert.ok((await dtoErrors(LoginDto, { username: "testuser", password: badPass })).length > 0, `expected reject pass ${JSON.stringify(badPass)}`);
  }
  assert.ok((await dtoErrors(ChangePasswordDto, { currentPassword: "old-password", newPassword: "Abc 123456!@" })).length > 0);
  assert.ok((await dtoErrors(ChangePasswordDto, { currentPassword: "old-password", newPassword: " Abc123456!@ " })).length > 0);
  assert.ok((await dtoErrors(ChangePasswordDto, { currentPassword: "old-password", newPassword: "Short1!a" })).length > 0);
  assert.equal((await dtoErrors(ChangePasswordDto, { currentPassword: "old-password", newPassword: "Str0ng#Pass!2027" })).length, 0);
  assert.equal(validateStrongPassword("Str0ng#Pass!2027", "admin"), null);
  assert.ok(validateStrongPassword("Abc 123456!@#", "admin") !== null);
  assert.ok(validateStrongPassword("Aaaaaaaaaa1!", "admin") !== null);
  assert.ok(validateStrongPassword("Admin#2027!Xy", "admin") !== null);
});

test("VAL-C03 & VAL-C04: chặn thẻ HTML trong lý do thẩm định và mã đối tượng bộ lọc nhật ký", async () => {
  assert.ok((await dtoErrors(ReviewScoreDto, { adminScore: 5, adminComment: "<script>alert(1)</script>" })).length > 0);
  assert.equal((await dtoErrors(ReviewScoreDto, { adminScore: 5, adminComment: "Trừ 2 điểm vì điểm < 5 ở tiêu chí phụ" })).length, 0);
  assert.ok((await dtoErrors(QueryAuditLogDto, { entityId: "<script>alert(1)</script>" })).length > 0);
});

test("SEC-I03: phân biệt mã SESSION_ENDED sau đăng xuất chủ động với SESSION_IDLE_TIMEOUT", async () => {
  const metrics = { observeSessionFailure() {}, observeSessionLatency() {} };
  const sessions = new SessionService(null, new ConfigService({ SINGLE_SESSION_ENABLED: true, SESSION_IDLE_TIMEOUT_SECONDS: 60 }), metrics as never);
  await sessions.claim("u1", "sid-logout", false);
  await sessions.release("u1", "sid-logout", true);
  await assert.rejects(
    sessions.check("u1", "sid-logout"),
    (error: unknown) => (error as { getResponse(): { code: string } }).getResponse().code === "SESSION_ENDED",
  );
  await assert.rejects(
    sessions.check("u1", "sid-expired-never-ended"),
    (error: unknown) => (error as { getResponse(): { code: string } }).getResponse().code === "SESSION_IDLE_TIMEOUT",
  );
});

test("SEC-I05: giới hạn 5 lần thử sai OTP sẽ hủy challenge và ghi audit MFA_CHALLENGE_EXHAUSTED kèm IP", async () => {
  const audits: Array<Record<string, unknown>> = [];
  const service = new LoginChallengeService(null, { record: async (entry: Record<string, unknown>) => { audits.push(entry); } } as never);
  const { challengeToken } = await service.issue({ id: "u-mfa", credentialVersion: 1 });
  for (let i = 1; i <= 5; i++) assert.equal((await service.attempt(challengeToken, "203.0.113.5")).attempts, i);
  await assert.rejects(
    service.attempt(challengeToken, "203.0.113.5"),
    (error: unknown) => (error as { getResponse(): { code: string } }).getResponse().code === "MFA_CHALLENGE_EXPIRED",
  );
  assert.equal(audits.length, 1);
  assert.equal(audits[0]?.action, "MFA_CHALLENGE_EXHAUSTED");
  assert.equal(audits[0]?.ip, "203.0.113.5");
});

test("SEC-L06: AdminFallbackModule giữ nguyên route quản trị thật và chặn route lạ theo quyền (401/403/404)", async () => {
  @Controller("api/v1/admin/dashboard")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles("ADMIN")
  class DummyDashboardController {
    @Get()
    index() { return { ok: true }; }
  }
  @Module({ controllers: [DummyDashboardController] })
  class DummyDashboardModule {}

  @Global()
  @Module({
    providers: [
      {
        provide: JwtService,
        useValue: {
          async verifyAsync(token: string) {
            if (token === "unit-token") return { sub: "u-unit", sid: "s-unit", tokenUse: "access", ver: 1, exp: 9_999_999_999, mfaVerified: true };
            if (token === "admin-token") return { sub: "u-admin", sid: "s-admin", tokenUse: "access", ver: 1, exp: 9_999_999_999, mfaVerified: true };
            throw new Error("invalid");
          },
        },
      },
      {
        provide: PrismaService,
        useValue: {
          user: {
            async findUnique({ where }: { where: { id: string } }) {
              if (where.id === "u-admin") return { id: "u-admin", role: "ADMIN", unitId: null, isActive: true, mustChangePassword: false, credentialVersion: 1, vneidSubject: null, unit: null };
              if (where.id === "u-unit") return { id: "u-unit", role: "UNIT", unitId: "unit-1", isActive: true, mustChangePassword: false, credentialVersion: 1, vneidSubject: null, unit: { isActive: true } };
              return null;
            },
          },
        },
      },
      { provide: SessionService, useValue: { async check() {} } },
      { provide: MfaService, useValue: { async assertAuthorized() {} } },
      JwtAuthGuard,
      RolesGuard,
    ],
    exports: [JwtService, PrismaService, SessionService, MfaService, JwtAuthGuard, RolesGuard],
  })
  class MockAuthModule {}

  @Module({
    imports: [MockAuthModule, DummyDashboardModule, AdminFallbackModule],
  })
  class TestAppModule {}

  const app = await NestFactory.create(TestAppModule, { logger: false, abortOnError: false });
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.listen(0, "127.0.0.1");
  const port = (app.getHttpServer().address() as { port: number }).port;
  try {
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/v1/admin/dashboard`)).status, 401);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/v1/admin/records`)).status, 401);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/v1/admin/dashboard`, { headers: { authorization: "Bearer unit-token" } })).status, 403);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/v1/admin/records`, { headers: { authorization: "Bearer unit-token" } })).status, 403);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/v1/admin/dashboard`, { headers: { authorization: "Bearer admin-token" } })).status, 200);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/v1/admin/records`, { headers: { authorization: "Bearer admin-token" } })).status, 404);
  } finally {
    await app.close();
  }
});
