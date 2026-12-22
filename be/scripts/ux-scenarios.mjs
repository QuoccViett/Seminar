/* global window, getComputedStyle, URL, performance, document, innerWidth, console */
import assert from "node:assert/strict";
import fs from "node:fs";
import process from "node:process";
import pg from "pg";
import { chromium } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
const origin = process.env.WEB_ORIGINS;
assert(
  process.env.NODE_ENV === "test" &&
    origin === "http://127.0.0.1:5197" &&
    new URL(process.env.DATABASE_URL).host === "127.0.0.1:55497" &&
    new URL(process.env.DATABASE_URL).pathname === "/seminar_load_test_nine",
);
const dir = "docs/evidence/ux/after/";
const scenario = process.argv[2],
  admin = ["batch", "accept", "layout"].includes(scenario);
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1366, height: 768 },
  locale: "vi-VN",
  timezoneId: "Asia/Ho_Chi_Minh",
  reducedMotion: "reduce",
});
const p = await context.newPage();
p.setDefaultTimeout(26000);
await context.route("**/*", (r) => (["127.0.0.1", ""].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort()));
const button = (name) => p.getByRole("button", { name, exact: true });
const label = (name) => p.getByLabel(name, { exact: true });
const result = { scenario, version: browser.version(), writes: [], scans: {} };
const scan = async (name) => {
  const audit = await new AxeBuilder({ page: p }).analyze();
  result.scans[name] = audit.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    count: v.nodes.length,
    element: v.nodes[0].target[0],
  }));
};
const capture = async (name) =>
  p.screenshot({
    path: dir + name + ".png",
    animations: "disabled",
    mask: [
      p.locator("header .ant-dropdown-trigger,.ant-avatar"),
      p.getByText(/Người dùng \d|Admin kiểm tải|load-unit-|load-admin-/i),
    ],
  });
async function score(code, n) {
  const field = label((admin ? "Điểm thẩm định " : "Điểm ") + code);
  await field.fill(String(n));
  await field.press("Tab");
}
try {
  const index = Number(process.env.UX_INDEX || { shared: 8, idle: 6, batch: 7, accept: 8, layout: 9, unit: 5 }[scenario]);
  const { username, unit_id: unitId } = (
    await db.query("select username,unit_id from users where role=$1 order by username offset $2 limit 1", [
      admin ? "ADMIN" : "UNIT",
      index,
    ])
  ).rows[0];
  const { pass } = JSON.parse(fs.readFileSync(process.env.LOAD_TEST_FIXTURE_PATH));
  p.on("response", async (r) => {
    if (r.url().endsWith("login/start")) {
      const body = await r.json();
      result.idleMs = body.idleExpiresAt - body.serverTime;
    }
    if (r.url().endsWith("auth/activity")) result.activities = (result.activities ?? 0) + 1;
  });
  await p.goto(origin + "/login");
  if (scenario === "shared") {
    await button("Đăng nhập").click();
    await p.getByText("Vui lòng nhập tên đăng nhập!").waitFor();
    await scan("validation");
    await button("Cấu hình sử dụng").focus();
    await p.keyboard.press("Enter");
    await p.getByRole("dialog").waitFor();
    await scan("requirements");
    await p.keyboard.press("Escape");
    await p.getByRole("dialog").waitFor({state:"hidden"});
    result.returnFocus=await button("Cấu hình sử dụng").evaluate(b=>document.activeElement===b);
    await p.goto(origin+"/onboarding/web-push");
    await p.getByText("Liên kết mời không hợp lệ.").waitFor();
    await scan("push-invalid");
    await p.goto(origin+"/login");
  }
  await p.getByPlaceholder("Tên đăng nhập").fill(username);
  await p.getByPlaceholder("Mật khẩu", { exact: true }).fill(pass);
  await p.getByPlaceholder("Mật khẩu", { exact: true }).press("Enter");
  await p.waitForURL("**/" + (admin ? "admin" : "unit") + "/**");
  const started = performance.now();
  await p.locator("main .ant-card").first().waitFor();
  p.on("request", (req) => {
    if (req.method() === "PUT" && req.url().endsWith("-batch")) result.writes.push(req.postDataJSON().items.length);
    if (req.url().endsWith("/accept-selected")) result.writes.push(req.postDataJSON().criterionIds.length);
  });
  if (scenario === "shared") {
    await p.getByRole("button",{name:/Mở tùy chọn tài khoản/}).click();
    await p.getByRole("menuitem",{name:"Cấu hình sử dụng"}).waitFor();
    await scan("account-menu");
    await p.getByRole("menuitem",{name:"Cấu hình sử dụng"}).click();
    await p.getByRole("dialog").waitFor();await p.keyboard.press("Escape");
    for(const path of ["change-password","security","403","not-found-test"]) {
      await p.goto(origin+"/"+path);await p.waitForLoadState("networkidle");
      await scan(path);
    }
    await p.getByRole("link",{name:"Về trang chính"}).click();
    await p.waitForURL("**/unit/dashboard");await p.locator("main .ant-card").first().waitFor();
    const popup = p.waitForEvent("popup");
    await p.evaluate(()=>{window.open("/unit/dashboard","_blank");});
    const second=await popup;
    await second.locator("main .ant-card").first().waitFor();
    const signal=p.evaluate(()=>new Promise(resolve=>window.addEventListener("auth:deadline",()=>resolve(true),{once:true})));
    await second.getByRole("button",{name:"Làm mới",exact:true}).click();
    result.twoTabs=await Promise.race([signal,p.waitForTimeout(6000).then(()=>false)]);
    await second.getByRole("button",{name:/Mở tùy chọn tài khoản/}).click();
    await second.getByRole("menuitem",{name:/Đăng xuất/}).click();
    await Promise.all([second.waitForURL("**/login"),p.waitForURL("**/login")]);
    result.syncedLogout=true;
    assert(result.twoTabs && result.returnFocus);
  } else if (scenario === "idle") {
    await p.getByText("Phiên làm việc sắp hết hạn", { exact: true }).waitFor({ timeout: 170000 });
    result.warningMs = Math.round(performance.now() - started);
    await p.waitForTimeout(900);
    const dialog = p.getByRole("dialog").filter({ hasText: "Phiên làm việc sắp hết hạn" });
    assert.equal(await dialog.evaluate((el) => getComputedStyle(el).opacity), "1");
    assert(await button("Tiếp tục làm việc").isVisible());
    await capture("idle");
    await scan("warning");
    await p.waitForURL("**/login", { timeout: 45000 });
    result.logoutMs = Math.round(performance.now() - started);
    await p
      .getByText(/Phiên đã hết hạn do không thao tác/)
      .first()
      .waitFor();
    await p.reload();
    await p.getByPlaceholder("Tên đăng nhập").waitFor();
    result.reloadRejected = true;
  } else if (!admin) {
    await button("Mở hồ sơ tự chấm").click();
    const row = (await db.query("select id from evaluations where unit_id=$1 and status='DRAFT'", [unitId])).rows[0];
    assert.equal(new URL(p.url()).searchParams.get("evaluationId"), row.id);
    for (let i = 1; i <= 5; i++) await score("C" + i, 1);
    for (let i = 4; i <= 5; i++) await score("C" + i, "");
    await button("Lưu tất cả thay đổi").click();
    await p.getByText("Đã lưu điểm và diễn giải", { exact: true }).waitFor();
    assert.deepEqual(result.writes, [3]);
    await scan("saved");
  } else {
    await p.getByRole("menuitem", { name: /Xử lý Hồ sơ/i }).click();
    const row = (
      await db.query(
        "select u.code,e.id from evaluations e join units u on e.unit_id=u.id where e.status='PENDING_REVIEW' and not exists (select 1 from criterion_scores where evaluation_id=e.id and admin_score is not null) and e.period_id=(select id from evaluation_periods where year=2098) order by u.created_at desc,u.code desc",
      )
    ).rows;
    await p
      .getByRole("button", { name: /Thẩm định LOAD/ })
      .first()
      .waitFor();
    const visible = await p.getByRole("button", { name: /Thẩm định LOAD/ }).allTextContents();
    const opened =
      row.find((r) => r.code === process.env.UX_CODE) ??
      row.find((r) => r.code === "LOAD-" + index) ??
      row.find((r) => visible.includes("Thẩm định " + r.code));
    if (!visible.includes("Thẩm định " + opened.code)) await button("Trang tiếp theo").first().click();
    await button("Thẩm định " + opened.code).click();
    const size = label("Số tiêu chí mỗi trang");
    await size.waitFor();
    if (scenario === "layout") {
      result.sizes = [];
      for (const [width, height] of [
        [1366, 768],
        [1536, 864],
        [1920, 1080],
        [768, 1024],
        [390, 844],
        [320, 700],
      ]) {
        await p.setViewportSize({ width, height });
        await p.waitForTimeout(500);
        result.sizes.push(
          await p.evaluate(() => ({
            width: innerWidth,
            pageOverflow: document.documentElement.scrollWidth - innerWidth,
            contentOverflow: document.querySelector("main").scrollWidth - document.querySelector("main").clientWidth,
            tableOverflow:
              document.querySelector(".review-table").scrollWidth - document.querySelector(".review-table").clientWidth,
          })),
        );
        if (width === 390) await capture("review-mobile");
      }
    } else if (scenario === "batch") {
      result.pages = [];
      for (const [value, n] of [
        ["5", 6],
        ["10", 3],
        ["20", 2],
        ["all", 1],
        ["5", 6],
      ]) {
        await size.selectOption(value);
        if (n > 1) {
          await button("Đến trang cuối").last().click();
          await p
            .locator(".review-criteria [aria-current=page]")
            .getAttribute("aria-label")
            .then((v) => assert.equal(v, "Trang " + n));
          await button("Về trang đầu").last().click();
        } else assert.equal(await p.locator(".review-criteria input[role=spinbutton]").count(), 30);
        result.pages.push(n);
      }
      for (let i = 1; i <= 8; i++) {
        if (i === 6) await p.locator(".review-criteria").getByLabel("Trang 2", { exact: true }).click();
        await label("Chọn để chấm C" + i).check();
        await score("C" + i, 0);
        if (i !== 8) await label("Lý do thẩm định C" + i).fill("Đối chiếu tài liệu");
      }
      await label("Tìm tiêu chí").fill("Tiêu chí 1");
      await button("Lưu điểm đã chọn").click();
      await button("Xác nhận").click();
      await button("Đến lỗi đầu tiên").waitFor();
      await p.getByRole("dialog").waitFor({ state: "hidden" });
      await scan("error");
      await capture("batch-error");
      await p.getByRole("button", { name: /C8: Cần nhập lý do/ }).click();
      await p.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Lý do thẩm định C8");
      result.focus = true;
      await p.keyboard.type("Da doi chieu");
      await button("Lưu điểm đã chọn").click();
      await p.getByText("Đã lưu thẩm định", { exact: true }).waitFor();
      assert.deepEqual(result.writes, [7, 1]);
    } else {
      await size.selectOption("all");
      await button("Chọn tất cả tiêu chí đủ điều kiện").click();
      for (let i = 26; i <= 30; i++) await label("Chọn để chấm C" + i).uncheck();
      await button("Chấp nhận điểm tự chấm đã chọn").click();
      await scan("confirm");
      await button("Xác nhận").click();
      await p.getByText(/Đã chấm 25\/30 ·/).waitFor();
      for (let i = 26; i <= 28; i++) {
        await score("C" + i, 0);
        await label("Lý do thẩm định C" + i).fill("Điều chỉnh theo hồ sơ");
      }
      await button("Lưu tất cả thẩm định").click();
      await p.getByText(/Đã chấm 28\/30 ·/).waitFor();
      for (let i = 29; i <= 30; i++) {
        await label("Chọn bổ sung C" + i).check();
        await label("Yêu cầu bổ sung C" + i).fill("Nộp bản cập nhật");
      }
      assert(await button("Hoàn tất thẩm định lần đầu").isDisabled());
      for (let i = 29; i <= 30; i++) {
        await button("Lưu tiêu chí C" + i).click();
        await p.getByText(new RegExp("Đã chấm " + i + "/30 ·")).waitFor();
      }
      await button("Lưu yêu cầu chờ mở bổ sung").click();
      await p.getByText(/Đã lưu yêu cầu chờ mở bổ sung/).waitFor();
      await button("Hoàn tất thẩm định lần đầu").click();
      await button("Xác nhận").click();
      await p.getByText("Đã hoàn tất thẩm định lần đầu", { exact: true }).last().waitFor();
      const check = (
        await db.query(
          "select count(*)::int as reviews, count(*) filter(where needs_supplement)::int as pending from criterion_scores s join audit_logs a on a.entity_id=s.id::text and a.action='REVIEW_SCORE' where s.evaluation_id=$1",
          [opened.id],
        )
      ).rows[0];
      assert.deepEqual(check, { reviews: 30, pending: 2 });
      result.audit = check;
      assert.deepEqual(result.writes, [25, 3, 1, 1]);
    }
  }
  result.elapsedMs = Math.round(performance.now() - started);
  result.passed = true;
} catch (e) {
  console.log(
    "failure",
    await p.evaluate(() => ({
      buttons: [...document.querySelectorAll("button")]
        .filter((b) => b.textContent.includes("Lưu"))
        .slice(-6)
        .map((b) => [b.textContent, !!b.closest("[aria-hidden=true]"), b.disabled]),
      dialogs: document.querySelectorAll("[role=dialog]").length,
      title: document.querySelector("h1")?.innerText,
    })),
  );
  // Never store an unreviewed failure screenshot in the evidence directory.
  result.passed = false;
  console.error(e.message.slice(0, 1600));
  process.exitCode = 1;
} finally {
  fs.writeFileSync(dir + scenario + ".json", JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result).slice(0, 550));
  await browser.close();
  await db.end();
}
