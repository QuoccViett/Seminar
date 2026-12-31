import assert from "node:assert/strict";
import { test } from "node:test";
import { periodLabel } from "../../../src/common/utils/period-label.util.js";
import { reportDate, submissionTimes } from "../../../src/modules/exports/generators/report-data.js";

test("periodLabel không lặp chữ Kỳ khi tên kỳ đã bắt đầu bằng Kỳ", () => {
  assert.equal(periodLabel("Kỳ kiểm thử 2011"), "Kỳ kiểm thử 2011");
  assert.equal(periodLabel("kỳ 1"), "kỳ 1");
  assert.equal(periodLabel("2026"), "Kỳ 2026");
  assert.equal(periodLabel("2026", true), "kỳ 2026");
});

test("submissionTimes gộp nộp lần đầu, giờ hệ thống khóa và nộp bổ sung", () => {
  const first = new Date("2026-12-29T00:07:43Z");
  const locked = new Date("2026-12-29T09:00:00Z");
  const supplement = new Date("2026-12-30T01:00:00Z");
  const empty = { submittedAt: null, autoLockedAt: null, supplementSubmittedAt: null };
  assert.equal(submissionTimes(empty), null);
  assert.equal(submissionTimes({ ...empty, submittedAt: first }), reportDate(first));
  assert.equal(submissionTimes({ ...empty, autoLockedAt: locked }), reportDate(locked));
  assert.equal(submissionTimes(empty, locked), reportDate(locked));
  assert.equal(submissionTimes({ ...empty, submittedAt: first, supplementSubmittedAt: supplement }), `Lần đầu: ${reportDate(first)}\nBổ sung: ${reportDate(supplement)}`);
  assert.equal(submissionTimes({ ...empty, autoLockedAt: locked, supplementSubmittedAt: supplement }), `Lần đầu: ${reportDate(locked)}\nBổ sung: ${reportDate(supplement)}`);
});
