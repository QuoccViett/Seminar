// Half-open intervals, unique people rather than repeated requests.
export function peak(events, start = "enter", end = "end") {
  const points = events
    .filter((e) => e[end] > e[start])
    .flatMap((e) => [
      [e[start], 1, e.probe],
      [e[end], -1, e.probe],
    ])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const active = new Map();
  let max = 0;
  for (const [, delta, key] of points) {
    const n = (active.get(key) || 0) + delta;
    if (n) active.set(key, n);
    else active.delete(key);
    max = Math.max(max, active.size);
  }
  return max;
}
const quantile = (values, q) => values.sort((a, b) => a - b)[Math.ceil(q * values.length) - 1] ?? null;
export function summarize(events, results, t0) {
  const first = Math.min(...events.map((e) => e.enter));
  const sent = results.map((r) => r.sent),
    ok = results.filter((r) => r.ok),
    durations = ok.map((r) => r.ms);
  const distinct = (items) => new Set(items.map((e) => e.probe)).size;
  const elapsed = Math.max(...events.map((e) => e.end)) - first;
  return {
    t0,
    sent: distinct(results),
    sendSpan: sent.length ? Math.max(...sent) - Math.min(...sent) : null,
    skew95: quantile(
      sent.map((s) => s - t0),
      0.95,
    ),
    skewMax: quantile(
      sent.map((s) => s - t0),
      1,
    ),
    skewMin: quantile(
      sent.map((s) => s - t0),
      0.00001,
    ),
    arrivals: distinct(events),
    within1s: distinct(events.filter((e) => e.enter < first + 1000)),
    business: distinct(events.filter((e) => e.business)),
    peakHttp: peak(events),
    peakBusiness: peak(events, "business", "done"),
    ok: distinct(ok),
    p50: quantile(durations, 0.5),
    p95: quantile(durations, 0.95),
    p99: quantile(durations, 0.99),
    errorP95: quantile(
      results.filter((r) => !r.ok).map((r) => r.ms),
      0.95,
    ),
    rps: elapsed > 0 ? Math.round((events.length * 1000) / elapsed) : null,
    unauthorized: events.filter((e) => e.status === 401).length,
    limited: events.filter((e) => e.status === 429).length,
    serverErrors: events.filter((e) => e.status >= 500).length,
    aborted: events.filter((e) => e.aborted).length,
    timeout: results.filter((r) => r.timeout).length,
    cellErrors: results.reduce((sum, r) => sum + r.errors, 0),
    mfa: results.filter((r) => r.mfa).length,
    duplicates: events.length - distinct(events),
    unmatched: results.filter((r) => !events.some((e) => e.probe === r.probe && e.requestId === r.requestId)).length,
  };
}
