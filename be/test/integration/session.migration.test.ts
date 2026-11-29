import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import pg from "pg";

/** Áp toàn bộ migration trên cơ sở dữ liệu test mới và xác nhận cột cùng index phiên. */
test("migration phiên áp dụng trên DB mới", async () => {
  const url = process.env.SESSION_MIGRATION_DATABASE_URL;
  assert.ok(url && new URL(url).pathname === "/session_migration_test" && ["localhost", "127.0.0.1"].includes(new URL(url).hostname), "Cần DB local session_migration_test mới riêng");
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    const existing = await db.query("SELECT to_regclass('public.refresh_tokens') AS name");
    assert.equal(existing.rows[0].name, null, "Database phải mới; test không tự reset");
    const command = process.platform === "win32" ? "npm.cmd" : "npm";
    const result = spawnSync(command, ["run", "db:migrate:deploy"], { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: url }, encoding: "utf8", shell: process.platform === "win32" });
    assert.equal(result.status, 0, "Không thể áp dụng migration trên DB kiểm thử");
    const column = await db.query("SELECT data_type, is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='refresh_tokens' AND column_name='session_id'");
    assert.deepEqual(column.rows[0], { data_type: "uuid", is_nullable: "YES" });
    const index = await db.query("SELECT indexname FROM pg_indexes WHERE schemaname='public' AND tablename='refresh_tokens' AND indexname='refresh_tokens_session_id_idx'");
    assert.equal(index.rowCount, 1);
  } finally { await db.end(); }
});
