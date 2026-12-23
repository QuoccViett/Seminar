import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";
import { URL } from "node:url";
import { log } from "node:console";
import express from "express";
import { chromium } from "playwright";
import "reflect-metadata";
import bcrypt from "bcryptjs";
import { AuthService } from "../../dist/modules/auth/auth.service.js";
import { SessionService } from "../../dist/common/session/session.service.js";

// Fixture API chỉ phục vụ browser test. Không kết nối dữ liệu triển khai hoặc tài khoản thật.
const evidence = resolve(process.env.DASHBOARD_EVIDENCE_DIR || ".tmp/dashboard-tabs");
await mkdir(evidence, { recursive: true });
const app = express();
const frontend = resolve("../fe/dist");
app.use(express.static(frontend));
app.use((_req, res) => res.sendFile(resolve(frontend, "index.html")));
const server = app.listen(0, "127.0.0.1");
await new Promise((done) => server.once("listening", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
const results = { fixtureApi: true, realAuthService: true, realDatabase: false, viewports: [], errors: [], consoleErrors: [], checks: [] };
const periodId = "11111111-1111-4111-8111-111111111111";
const rows = Array.from({ length: 24 }, (_, index) => ({ evaluationId: `evaluation-${index}`, unitId: `unit-${index}`, rank: index + 1, scoreRank: index + 1, unitName: `Đơn vị kiểm thử ${String(index + 1).padStart(2, "0")}`, status: index < 8 ? "FINALIZED" : index >= 20 ? "DRAFT" : "PENDING_REVIEW", selfTotal: index >= 22 ? null : 290 - index * 8, currentTotal: index >= 22 ? null : 280 - index * 8, hasScore: index < 22, ratingLabel: index < 8 ? "Xuất sắc" : null, ratingColor: "#2F7D50", suggestedRating: index < 8 ? "EXCELLENT" : null, isFinal: index < 8, submittedAt: index >= 20 ? null : "2026-12-01T08:00:00Z", updatedAt: "2026-12-02T03:00:00Z" }));
const distribution = { finalizedCount: 8, validScoreCount: 8, unscoredCount: 16, missingPercentCount: 0, items: [{ rating: "EXCELLENT", label: "Xuất sắc", color: "#2F7D50", rangeLabel: "Trên 85%", count: 8, percent: 100 }], buckets: [{ key: "low", label: "Dưới 50%", count: 0, percent: 0 }, { key: "pass", label: "Từ 50% đến dưới 65%", count: 0, percent: 0 }, { key: "good", label: "Từ 65% đến 85%", count: 0, percent: 0 }, { key: "excellent", label: "Trên 85%", count: 8, percent: 100 }] };
const overview = { periodId, totalUnits: 24, submittedCount: 18, notSubmittedCount: 4, supplementPendingCount: 2, progressPercent: 75, finalizedCount: 8, finalizedProgressPercent: 33.33, statusCounts: { DRAFT: 4, PENDING_REVIEW: 6, SUPPLEMENT_REQUESTED: 2, SUPPLEMENT_SUBMITTED: 2, SUPPLEMENT_EXPIRED: 2, FINALIZED: 8 }, officialResults: { totalFinalScore: 2020, averageFinalScore: 252.5, averageFinalPercent: 84.17 } };
const deductions = { items: Array.from({ length: 12 }, (_, index) => ({ criterionId: `criterion-${index}`, code: `TC${index + 1}`, name: `Tổ chức triển khai công tác thanh niên và hoạt động tại đơn vị — tiêu chí ${index + 1}`, unitsDeducted: 8 - Math.floor(index / 2), eligibleUnits: 8, percent: (8 - Math.floor(index / 2)) / 8 * 100, totalPointsDeducted: 20 - index })) };
try {
  for (const role of ["ADMIN", "UNIT"]) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 1000 } });
    const page = await context.newPage();
    page.on("pageerror", (error) => results.errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") results.consoleErrors.push(message.text()); });
    const calls = [];
    const user = { id: `user-${role}`, username: "browser-fixture", fullName: "Tài khoản kiểm thử", role, unitId: role === "UNIT" ? "unit-1" : null, mustChangePassword: false, mfaAvailable: true };
    const account = { ...user, passwordHash: await bcrypt.hash("fixture-only-password", 4), credentialVersion: 0, isActive: true, unit: role === "UNIT" ? { isActive: true } : null };
    const sessions = new SessionService(null, { get: () => undefined }, { observeSessionFailure() {}, observeSessionLatency() {} });
    let oldRefreshRevoked = false;
    const database = { user: { findUnique: async () => account }, $transaction: async (action) => action({
      user: { updateMany: async () => ({ count: 1 }) },
      refreshToken: { create: async () => ({}), updateMany: async () => { oldRefreshRevoked = true; return { count: 1 }; } },
    }) };
    const auth = new AuthService(database, { signAsync: async (payload) => JSON.stringify(payload) }, undefined, undefined, undefined, sessions);
    await sessions.claim(user.id, "previous-browser-session", false);
    await page.route("**/api/v1/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace("/api/v1", "");
      calls.push(path);
      let body;
      if (path === "/auth/login/start") {
        const pair = await auth.startLogin(request.postDataJSON());
        body = { accessToken: pair.accessToken, refreshCookie: true, user: pair.user, expiresIn: pair.expiresIn };
      }
      else if (path === "/auth/refresh") body = { accessToken: "browser-fixture-access", refreshCookie: true, user, expiresIn: 900 };
      else if (path === "/auth/me") body = user;
      else if (path === "/notifications/unread-count") body = { count: 0 };
      else if (path === "/evaluation-periods") body = { items: [{ id: periodId, name: "Kỳ đánh giá kiểm thử", year: 2026, publishedAt: "2026-12-01T00:00:00Z" }], total: 1 };
      else if (path === "/admin/dashboard") body = overview;
      else if (path === "/admin/dashboard/progress-trend") body = {
        updatedAt: "2026-12-07T03:30:00Z",
        points: [3, 6, 10, 12, 15, 17, 18].map((submittedAt, index) => ({
          date: `2026-12-0${index + 1}`, submittedAt,
          firstReviewedAt: [1, 4, 6, 9, 10, 12, 14][index], finalizedAt: [0, 1, 2, 4, 4, 6, 8][index],
        })),
      };
      else if (path === "/admin/dashboard/leaderboard") body = { items: rows, total: rows.length };
      else if (path === "/admin/dashboard/score-distribution") body = distribution;
      else if (path === "/admin/dashboard/criteria-deductions") body = deductions;
      else body = { items: [], total: 0 };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.goto(`${origin}/login`);
    await page.getByPlaceholder("Tên đăng nhập").fill("browser-fixture");
    await page.getByPlaceholder("Mật khẩu", { exact: true }).fill("fixture-only-password");
    await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
    await page.waitForURL(`**/${role.toLowerCase()}/dashboard*`);
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.equal(calls.filter((path) => path === "/auth/login/start").length, 1);
    assert.equal(await sessions.touch(user.id, "previous-browser-session"), false);
    assert.equal(oldRefreshRevoked, true);
    results.checks.push(`${role}OldSessionReplaced`, `${role}OldRefreshRevoked`);
    if (role === "UNIT") await page.goto(`${origin}/unit/notifications`);
    const title = page.locator("aside").getByText("Hệ Thống Đánh Giá", { exact: true });
    const subtitle = page.locator("aside").getByText("Xếp Loại", { exact: true });
    await title.waitFor();
    const titleBox = await title.boundingBox(), subtitleBox = await subtitle.boundingBox();
    assert.ok(subtitleBox.y > titleBox.y);
    assert.ok(Math.abs(titleBox.x + titleBox.width / 2 - subtitleBox.x - subtitleBox.width / 2) < 1);
    await page.screenshot({ path: resolve(evidence, `sidebar-${role.toLowerCase()}.png`), fullPage: true });
    if (role === "ADMIN") {
      await page.getByRole("tab", { name: "Tiến độ" }).waitFor();
      assert.equal(await page.getByRole("tab").count(), 3);
      const summary = page.getByLabel("Thống kê tổng quan");
      assert.equal(await summary.locator(".ant-statistic").count(), 4);
      const trend = page.getByRole("figure", { name: "Biểu đồ cột và đường tiến độ hồ sơ lũy kế" });
      await trend.waitFor();
      assert.equal(await trend.getByRole("button").count(), 7);
      const daily = page.getByLabel("Tóm tắt tiến độ theo ngày");
      await daily.getByText("Lũy kế đến 07/12/2026").waitFor();
      await trend.getByRole("button").nth(2).focus();
      await daily.getByText("Lũy kế đến 03/12/2026").waitFor();
      assert.deepEqual(await daily.locator("strong").allTextContents(), ["10", "6", "2"]);
      await trend.getByRole("button").last().focus();
      results.checks.push("dailyChartFocusAndSummary");
      const before = calls.filter((path) => path.startsWith("/admin/dashboard")).length;
      for (const [tab, filename] of [["Tiến độ", "progress"], ["Bảng xếp hạng", "ranking"], ["Phân tích", "analytics"]]) {
        await page.getByRole("tab", { name: tab }).click();
        await page.screenshot({ path: resolve(evidence, `admin-${filename}.png`), fullPage: true });
        assert.equal(await summary.locator(".ant-statistic").count(), 4);
      }
      assert.equal(calls.filter((path) => path.startsWith("/admin/dashboard")).length, before);
      const analytics = page.getByRole("tabpanel");
      assert.equal(await analytics.locator('[role="img"]').filter({ hasText: "" }).count() >= 10, true);
      await page.getByRole("button", { name: "Xem toàn bộ 12 tiêu chí" }).click();
      assert.equal(await page.getByRole("figure", { name: "Biểu đồ số đơn vị bị trừ điểm theo tiêu chí" }).getByRole("img").count(), 12);
      await page.getByRole("tab", { name: "Bảng xếp hạng" }).click();
      await page.getByRole("tabpanel").getByTitle("2", { exact: true }).click();
      await page.getByLabel("Tìm đơn vị trong bảng xếp hạng").fill("don vi kiem thu 21");
      const row = page.getByRole("tabpanel").getByRole("row").filter({ hasText: "Đơn vị kiểm thử 21" });
      assert.equal(await row.getByRole("cell").first().innerText(), "—");
      await page.getByLabel("Tìm đơn vị trong bảng xếp hạng").fill("don vi kiem thu 11");
      const ranked = page.getByRole("tabpanel").getByRole("row").filter({ hasText: "Đơn vị kiểm thử 11" });
      assert.equal(await ranked.getByRole("cell").first().innerText(), "11");
      await page.getByLabel("Tìm đơn vị trong bảng xếp hạng").fill("");
      await page.locator(".ant-pagination-options .ant-select").click();
      await page.locator(".ant-select-dropdown:visible .ant-select-item-option-content").filter({ hasText: /^20/ }).click();
      assert.equal(await page.getByRole("tabpanel").locator("tbody tr[data-row-key]").count(), 20);
      await page.locator(".ant-pagination-options .ant-select").click();
      await page.locator(".ant-select-dropdown:visible .ant-select-item-option-content").filter({ hasText: /^50/ }).click();
      assert.equal(await page.getByRole("tabpanel").locator("tbody tr[data-row-key]").count(), 24);
      await page.getByRole("tab", { name: "Bảng xếp hạng" }).focus();
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("Enter");
      assert.equal(await page.getByRole("tab", { name: "Tiến độ" }).getAttribute("aria-selected"), "true");
      results.checks.push("threeTabs", "fourPersistentCards", "noFetchOnTabSwitch", "globalRanksAfterSearch", "draftNotRanked", "top10AndAllCriteria", "pageSizes20And50", "keyboardTabNavigation");
      for (const width of [1920, 1366, 768, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        for (const tab of ["Tiến độ", "Bảng xếp hạng", "Phân tích"]) {
          await page.getByRole("tab", { name: tab }).click();
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
          assert.equal(overflow, false, `${tab} width=${width}`);
          const boxes = await summary.locator(".ant-col").evaluateAll((elements) => elements.map((element) => ({ x: Math.round(element.getBoundingClientRect().x), y: Math.round(element.getBoundingClientRect().y) })));
          const columns = boxes.filter((box) => box.y === boxes[0].y).length;
          assert.equal(columns, width >= 992 ? 4 : width >= 576 ? 2 : 1);
          results.viewports.push({ role, width, tab, columns, overflow });
          if (width === 390) await page.screenshot({ path: resolve(evidence, `mobile-${tab === "Tiến độ" ? "progress" : tab === "Phân tích" ? "analytics" : "ranking"}.png`), fullPage: true });
          if (width === 390 && tab === "Phân tích") {
            await page.getByRole("figure", { name: "Biểu đồ cột phổ điểm hồ sơ đã chốt" }).scrollIntoViewIfNeeded();
            await page.screenshot({ path: resolve(evidence, "mobile-score-chart.png"), fullPage: true });
            await page.getByRole("figure", { name: "Biểu đồ số đơn vị bị trừ điểm theo tiêu chí" }).scrollIntoViewIfNeeded();
            await page.screenshot({ path: resolve(evidence, "mobile-deduction-chart.png"), fullPage: true });
          }
        }
      }
      // Kiểm vùng bố cục CSS tương đương zoom 200%, không giả là thao tác zoom trình duyệt thật.
      await page.setViewportSize({ width: 683, height: 500 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      results.checks.push("200PercentEquivalentLayout");
    }
    await page.setViewportSize({ width: 1366, height: 1000 });
    const collapse = page.getByRole("button", { name: role === "ADMIN" ? "Thu gọn menu quản trị" : "Thu gọn menu đơn vị" });
    await collapse.click();
    assert.equal(await title.count(), 0);
    await page.getByRole("button", { name: role === "ADMIN" ? "Mở menu quản trị" : "Mở menu đơn vị" }).click();
    await title.waitFor();
    await page.screenshot({ path: resolve(evidence, `login-${role.toLowerCase()}-completed.png`), fullPage: true });
    results.checks.push(`${role}SidebarTwoLines`, `${role}SidebarCollapse`, `${role}LoginNoDialog`);
    await context.close();
  }
  assert.deepEqual(results.errors, []);
  assert.deepEqual(results.consoleErrors, []);
  results.passed = true;
} finally {
  await writeFile(resolve(evidence, "browser-results.json"), JSON.stringify(results, null, 2));
  await browser.close();
  await new Promise((done) => server.close(done));
}
log(JSON.stringify(results));
