/* global URL, document, innerWidth, console, performance */
import { chromium } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
import pg from "pg";
import fs from "node:fs";
import assert from "node:assert/strict";
import process from "node:process";
const stage = process.argv[2],
  origin = process.env.WEB_ORIGINS;
assert(
  ["before", "after"].includes(stage) &&
    process.env.NODE_ENV === "test" &&
    origin === "http://127.0.0.1:5197" &&
    new URL(process.env.DATABASE_URL).host === "127.0.0.1:55497" &&
    new URL(process.env.DATABASE_URL).pathname === "/seminar_load_test_nine",
);
const dir = "docs/evidence/ux/" + stage;
fs.mkdirSync(dir, { recursive: true });
const { pass } = JSON.parse(fs.readFileSync(process.env.LOAD_TEST_FIXTURE_PATH));
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const browser = await chromium.launch(),
  report = process.argv.includes("--dashboards")
    ? JSON.parse(fs.readFileSync(dir + "/results.json"))
    : { chromium: browser.version(), pages: {} };
try {
  for (const role of ["unit", "admin"]) {
    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
      locale: "vi-VN",
      timezoneId: "Asia/Ho_Chi_Minh",
      reducedMotion: "reduce",
    });
    await ctx.route("**/*", (r) => {
      const url = new URL(r.request().url());
      if (!["127.0.0.1", ""].includes(url.hostname)) return r.abort();
      if (stage === "before" && process.argv.includes("--dashboards") && url.port === "5197") {
        url.port = "5199";
        return r.continue({ url: url.href });
      }
      return r.continue();
    });
    const p = await ctx.newPage();
    p.setDefaultTimeout(20000);
    const snap = async (name, photo = true) => {
      await p.waitForLoadState("networkidle");
      await p.locator(".ant-spin-spinning").first().waitFor({ state: "hidden" });
      if (photo)
        await p.screenshot({
          path: dir + "/" + name + ".png",
          animations: "disabled",
          mask: [
            p.locator("header .ant-dropdown-trigger,.ant-avatar,input[type=password]"),
            p.getByText(/Người dùng \d|Admin kiểm tải|load-unit-|load-admin-/i),
          ],
        });
      const scan = await new AxeBuilder({ page: p }).analyze();
      report.pages[name] = {
        overflow: await p.evaluate(() => document.documentElement.scrollWidth - innerWidth),
        violations: scan.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          count: v.nodes.length,
          element: v.nodes[0].target.join(" ").replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "[id]"),
        })),
      };
      console.log(name, report.pages[name].violations.map((v) => v.id).join(","));
      fs.writeFileSync(dir + "/results.json", JSON.stringify(report, null, 2));
    };
    const user = (
      await db.query("select username from users where role=$1 order by username limit 1 offset 1", [role.toUpperCase()])
    ).rows[0];
    await p.goto(origin + "/login");
    await p.getByPlaceholder("Tên đăng nhập").waitFor();
    if (role === "unit") await snap("login");
    await p.getByPlaceholder("Tên đăng nhập").fill(user.username);
    await p.getByPlaceholder("Mật khẩu", { exact: true }).fill(pass);
    const start = performance.now();
    await p.getByRole("button", { name: "Đăng nhập", exact: true }).click();
    await p.waitForURL("**/" + role + "/**");
    report[role + "LoginMs"] = Math.round(performance.now() - start);
    await p.locator("main .ant-card").first().waitFor();
    await p.waitForLoadState("networkidle");
    if (role === "admin") await p.getByText("Tiến độ", { exact: true }).first().waitFor();
    else await p.getByText("Tiến độ đã nhập", { exact: true }).waitFor();
    await snap(role + "-dashboard");
    if (stage === "after" && role === "admin") {
      await p.getByText("Tiến độ xử lý hồ sơ theo ngày", { exact: true }).scrollIntoViewIfNeeded();
      await p
        .locator(".trend-legend")
        .first()
        .evaluate((e) => e.scrollIntoView({ block: "start" }));
      await snap("trend");
    }
    if (process.argv.includes("--dashboards")) {
      await ctx.close();
      continue;
    }
    for (const path of role === "admin"
      ? ["users", "units", "config", "reports", "notifications", "audit-log", "records"]
      : ["profile", "notifications", "records"]) {
      await p.goto(origin + "/" + role + "/" + path);
      await p.waitForLoadState("networkidle");
      await snap(role + "-" + path, ["records", "audit-log"].includes(path));
    }
    if (role === "admin") {
      await p
        .getByRole("button", { name: /Thẩm định LOAD/ })
        .first()
        .click();
      await p.locator(".review-criteria").waitFor();
      await p.waitForTimeout(650);
      await snap("review");
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  await db.end();
}
