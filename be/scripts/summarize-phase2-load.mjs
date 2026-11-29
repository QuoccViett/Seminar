import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";
import console from "node:console";

/** Tổng hợp duy nhất bằng chứng công khai của lượt k6; không mở fixture hoặc log private. */
const directory = resolve(process.argv[2] ?? "be/.tmp/phase2-load-results");
const json = async name => JSON.parse(await readFile(resolve(directory, name), "utf8"));
const result = await json("result.json");
const environment = await json("environment.json");
const rows = [];
const queryCount = text => Number(/^seminar_db_query_duration_seconds_count (\d+)$/m.exec(text)?.[1] ?? NaN);
for (const name of ["baseline", "phase2"]) {
  const summary = await json(`${name}-1000-summary.json`);
  const metric = await readFile(resolve(directory, `${name}-1000-metrics.txt`), "utf8");
  const samples = (await json(`${name}-1000-resources.json`)).filter(item => item.metrics);
  assert.ok(samples.length >= 2);
  const first = samples[0]; const last = samples.at(-1);
  const seconds = (Date.parse(last.at) - Date.parse(first.at)) / 1000;
  const queries = queryCount(last.metrics.join("\n")) - queryCount(first.metrics.join("\n"));
  assert.ok(Number.isFinite(queries) && queries > 0 && seconds > 0);
  const cache = Object.fromEntries([...metric.matchAll(/^seminar_cache_requests_total\{result="(\w+)"\} (\d+)$/gm)].map(match => [match[1], Number(match[2])]));
  const requests = Object.values(cache).reduce((sum, count) => sum + count, 0);
  rows.push({ version: name, requestsPerSecond: summary.metrics.http_reqs.rate,
    readP95Ms: summary.metrics["http_req_duration{operation:read}"]["p(95)"], writeP95Ms: summary.metrics["http_req_duration{operation:write}"]["p(95)"],
    errorRate: summary.metrics.workload_errors.value, sessionReplaced: summary.metrics.session_replaced.count,
    dbQueriesPerSecond: queries / seconds, querySampleSeconds: seconds, writeProbe: result.versions[name].writeProbe,
    cacheHitRatio: requests ? ((cache.l1 ?? 0) + (cache.l2 ?? 0)) / requests : null, cache, authCacheTtlMs: result.versions[name].authCacheTtlMs ?? 5000,
  });
}
const comparison = { passed: result.passed, baselineCommit: environment.baselineCommit, phase2Commit: environment.currentCommit, rows,
  writeQueriesReducedBy: rows[0].writeProbe.queriesPerWrite - rows[1].writeProbe.queriesPerWrite,
  note: "Cùng runner, fixture, rate limit; baseline TTL danh tính 5000 ms (giới hạn Phase 1), Phase 2 TTL 60000 ms (mặc định mới). Query/giây đo chênh counter trong cửa sổ metric của lượt 1000 VU. Baseline là main trước Phase 2." };
await writeFile(resolve(directory, "comparison.json"), JSON.stringify(comparison, null, 2));
console.log(JSON.stringify(comparison));
