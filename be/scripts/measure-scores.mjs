/* global URL, fetch, performance, Buffer, console */
import pg from "pg";
import process from "node:process";
import assert from "node:assert/strict";
import fs from "node:fs";
const stage = process.argv[2],
  url = new URL(process.env.DATABASE_URL);
assert(
  ["before", "after"].includes(stage) &&
    process.env.NODE_ENV === "test" &&
    url.host === "127.0.0.1:55497" &&
    url.pathname === "/seminar_load_test_nine",
);
const db = new pg.Client({ connectionString: url.href });
await db.connect();
await db.query("CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
const base = "http://127.0.0.1:3197/api/v1/",
  results = [];
try {
  for (const review of [false, true]) {
    const { username, unit_id } = (
      await db.query("select * from users where role=$1 order by username offset $2 limit 1", [
        review ? "ADMIN" : "UNIT",
        stage === "before" ? 2 : 4,
      ])
    ).rows[0];
    const password = JSON.parse(fs.readFileSync(process.env.LOAD_TEST_FIXTURE_PATH)).pass;
    const login = await fetch(base + "auth/login/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, force: true }),
    });
    assert(login.ok);
    const { accessToken } = await login.json();
    const { id } = (
      await db.query(
        "select e.id from evaluations e join evaluation_periods p on p.id=e.period_id where p.year=$1 and ($2::uuid is null or e.unit_id=$2) order by e.id offset $3 limit 1",
        [review ? 2098 : 2099, unit_id, review ? (stage === "before" ? 2 : 4) : 0],
      )
    ).rows[0];
    const rows = (
      await db.query("select criterion_id,updated_at from criterion_scores where evaluation_id=$1 order by criterion_id", [id])
    ).rows;
    for (const n of [1, 5, 30, ...(review ? [] : [0])]) {
      const body = n
        ? JSON.stringify({
            items: rows
              .slice(0, n)
              .map(({ criterion_id: criterionId, updated_at }) => ({
                criterionId,
                ...(stage === "after" ? { expectedUpdatedAt: updated_at.toISOString() } : {}),
                ...(review ? { adminScore: n / 100, adminComment: "Đánh giá" } : { selfScore: n / 100, selfNote: "Đã nhập" }),
              })),
          })
        : "{}";
      const endpoint =
        (review ? "admin/" : "") +
        "evaluations/" +
        id +
        "/" +
        (n ? "scores/" + (review ? "review" : "self") + "-batch" : "submit");
      await db.query("select pg_stat_statements_reset()");
      const start = performance.now(),
        response = await fetch(base + endpoint, {
          method: n ? "PUT" : "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + accessToken },
          body,
        }),
        raw = await response.text(),
        ms = performance.now() - start;
      const stats = (
        await db.query(
          "select sum(calls)::int sql,sum(calls) filter(where query ilike 'BEGIN%')::int tx,sum(calls) filter(where query ~* 'FOR (SHARE|UPDATE)')::int locks,sum(calls) filter(where query ~* 'SAVEPOINT')::int savepoints,round(sum(total_exec_time)::numeric,2) as db_ms from pg_stat_statements where dbid=(select oid from pg_database where datname=current_database()) and query not like '%pg_stat_statements%'",
        )
      ).rows[0];
      const ok = response.ok && (!n || JSON.parse(raw).results.filter((i) => i.ok).length === n);
      results.push({
        action: review ? "review" : n ? "self" : "submit",
        n,
        ok,
        ms: Math.round(ms),
        sent: Buffer.byteLength(body),
        received: Buffer.byteLength(raw),
        ...stats,
      });
      console.log(results.at(-1));
      if (!ok) {
        console.log(response.status, JSON.parse(raw).code, JSON.parse(raw).results?.[0]?.error?.code);
        process.exitCode = 1;
        break;
      }
      for (const row of rows)
        row.updated_at = (
          await db.query("select updated_at from criterion_scores where evaluation_id=$1 and criterion_id=$2", [
            id,
            row.criterion_id,
          ])
        ).rows[0].updated_at;
    }
  }
  fs.mkdirSync("docs/evidence/perf", { recursive: true });
  fs.writeFileSync("docs/evidence/perf/" + stage + ".json", JSON.stringify(results, null, 2));
} finally {
  await db.end();
}
