import { test } from "node:test";
import assert from "node:assert/strict";
import { progressTrend } from "../../../../src/modules/dashboard/progress-trend.js";

test("Qua nửa đêm Việt Nam: 10 + 4 hồ sơ, 2 tự khóa; cộng dồn trước khoảng và dừng ở kỳ đóng", () => {
  const start = new Date("2026-12-01T16:59:00Z"),
    next = new Date("2026-12-01T17:00:00Z");
  const rows = Array.from({ length: 16 }, (_, i) => ({
    submittedAt: i < 10 ? start : i < 14 ? next : null,
    firstReviewedAt: next,
    finalizedAt: null,
  }));
  const now = new Date("2026-12-11T00:00:00Z");
  assert.deepEqual(
    progressTrend(start, next, now, "all", rows).map((p) => p.submittedAt),
    [10, 14],
  );
  assert.equal(progressTrend(start, null, now, "7d", rows)[0]!.submittedAt, 14);
  assert.equal(progressTrend(start, null, now, "7d", rows).length, 7);
  assert.deepEqual(progressTrend(next, null, start, "30d", rows), []);
});
