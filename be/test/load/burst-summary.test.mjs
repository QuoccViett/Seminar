import test from "node:test";
import assert from "node:assert/strict";
import { peak, summarize } from "../../scripts/burst-summary.mjs";
test("half-open intervals and distinct probes across instances", () => {
  const events = [
    { probe: "a", enter: 0, end: 10 },
    { probe: "b", enter: 2, end: 10 },
    { probe: "b", enter: 3, end: 6 },
    { probe: "c", enter: 10, end: 12, status: 429 },
    { probe: "d", enter: 11, end: 13, aborted: true },
    { probe: "e", enter: 1000, end: 1002 },
  ];
  assert.equal(peak(events), 2);
  const s = summarize(events, [], 0);
  assert.equal(s.duplicates, 1);
  assert.equal(s.limited, 1);
  assert.equal(s.within1s, 4);
  assert.equal(s.aborted, 1);
});
