/* global console */
import http from "k6/http";
import { sleep, check } from "k6";
import { SharedArray } from "k6/data";
import exec from "k6/execution";

const units = new SharedArray("units", () => JSON.parse(open(__ENV.FIXTURE_PATH)).units);
const [cfg] = new SharedArray("config", () => {
  const f = JSON.parse(open(__ENV.FIXTURE_PATH));
  delete f.units;
  delete f.admins;
  return [f];
});
if (
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(cfg.baseUrl) ||
  !/^[ABCD]$/.test(cfg.mode) ||
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(__ENV.BARRIER)
)
  throw Error("Chỉ dùng localhost");
const mode = cfg.mode,
  base = cfg.baseUrl + "/api/v1/";
export const options = {
  scenarios: { burst: { executor: "per-vu-iterations", vus: units.length, iterations: 1, maxDuration: "150s" } },
  thresholds: {
    checks: ["rate==1"],
    "http_req_duration{operation:main}": ["p(95)<" + { A: 3000, B: 800, C: 1500, D: 2000 }[mode]],
  },
};
export default function () {
  const u = units[exec.vu.idInTest - 1],
    path = base + "evaluations/" + u.evaluationId;
  const url = { A: base + "auth/login/start", B: path, C: path + "/scores/self-batch", D: path + "/submit" }[mode];
  const headers = { "Content-Type": "application/json", "X-Test-Run": cfg.runId, "X-Test-Probe": u.probe };
  if (mode === "A") {
    headers.Origin = "http://127.0.0.1:5197";
    headers["X-Browser-Session"] = "1";
  } else headers.Authorization = "Bearer " + u.token;
  const body =
    mode === "B"
      ? null
      : JSON.stringify(
          mode === "A"
            ? { username: "load-unit-" + u.index, password: cfg.password, force: false }
            : mode === "C"
              ? {
                  items: cfg.criteria.map((c) => ({
                    criterionId: c.id,
                    selfScore: c.maxScore,
                    selfNote: "LOAD:" + cfg.runId + ":" + u.index,
                  })),
                }
              : {},
        );
  const method = { A: "POST", B: "GET", C: "PUT", D: "POST" }[mode];
  const params = { headers, redirects: 0, timeout: "30s", tags: { operation: "main", name: mode } };
  // Spread only preparation, never the main request. Warm the connection outside the sample.
  sleep(u.index * 0.002);
  const warm = http.get(base + "health", { tags: { name: "warm" } });
  if (warm.status !== 200) throw Error("Không kết nối được API test");
  const gate = http.post(__ENV.BARRIER + "/ready", u.probe, { timeout: "90s" });
  if (gate.status !== 200) throw Error("Chưa đủ VU");
  const t0 = Number(gate.body);
  if (Date.now() < t0) sleep((t0 - Date.now()) / 1000);
  const sent = Date.now();
  const response = http.request(method, url, body, params);
  let ok = false,
    errors = 0,
    mfa = false;
  try {
    const data = response.json();
    if (response.status === 200) {
      if (mode === "A") {
        mfa = !!data.mfaRequired;
        if (!mfa && data.accessToken && data.user.id === u.userId && data.refreshCookie) {
          const me = http.get(base + "auth/me", {
            headers: { Authorization: "Bearer " + data.accessToken },
            tags: { name: "verify" },
          });
          ok = me.status === 200 && me.json().id === u.userId;
        }
      } else if (mode === "B") {
        const leaves = (nodes) => nodes.flatMap((c) => (c.children?.length ? leaves(c.children) : [c.criterionId]));
        const ids = new Set(leaves(data.criteria));
        ok =
          data.id === u.evaluationId &&
          data.periodId === cfg.periodId &&
          data.unit.id === u.unitId &&
          ids.size === 30 &&
          cfg.criteria.every((c) => ids.has(c.id));
      } else if (mode === "C") {
        const ids = new Set(data.results.filter((r) => r.ok === true).map((r) => r.criterionId));
        errors = cfg.criteria.filter((c) => !ids.has(c.id)).length;
        ok = data.results.length === 30 && !errors;
      } else ok = data.id === u.evaluationId && data.status === "PENDING_REVIEW" && !!data.submittedAt && !data.autoLockedAt;
    }
  } catch {
    ok = false;
  }
  check(ok, { "Hoàn tất nghiệp vụ": (v) => v });
  console.log(
    "RESULT " +
      JSON.stringify({
        probe: u.probe,
        sent,
        status: response.status,
        ms: response.timings.duration,
        ok,
        errors,
        mfa,
        timeout: response.error_code === 1050,
        requestId: response.headers["X-Request-Id"],
      }),
  );
}
