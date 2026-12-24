import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDoc } from "../src/core/doc";
import { buildDays } from "../src/core/day";
import { dragPlan, snapMinute } from "../src/core/drag";

const day = (body: string, minute = 23 * 60) => buildDays(["2026-12-21"], { entries: parseDoc(`%% hours desk %%\n${body}\n%% /hours desk %%\n`, "2026-12-21").entries, now: { date: "2026-12-21", minute } })[0];

test("a shared edge moves both entries; a free edge stops at its neighbour", () => {
	const d = day("- 09:00 – 10:00 **A** ^a\n- 10:00 – 11:00 **B** ^b\n- 12:00 – 13:00 **C** ^c");
	const [a, b, c] = d.entries;
	const end = dragPlan(d, a, "end")!;
	assert.equal(end.partner?.id, "b");
	assert.deepEqual([end.min, end.max], [541, 659]);
	const bStart = dragPlan(d, b, "start")!;
	assert.equal(bStart.partner?.id, "a");
	const bEnd = dragPlan(d, b, "end")!;
	assert.equal(bEnd.partner, null);
	assert.deepEqual([bEnd.min, bEnd.max], [601, 720]);
	const cStart = dragPlan(d, c, "start")!;
	assert.deepEqual([cStart.min, cStart.max, cStart.partner], [660, 779, null]);
});

test("an open entry closed by the next start shares that edge", () => {
	const d = day("- 09:00 – **A** ^a\n- 10:00 – 11:00 **B** ^b");
	assert.equal(dragPlan(d, d.entries[0], "end")?.partner?.id, "b");
});

test("a running entry's end does not drag, and its start stays before now", () => {
	const d = day("- 09:00 – **A** ^a", 10 * 60);
	assert.equal(dragPlan(d, d.entries[0], "end", 600), null);
	assert.equal(dragPlan(d, d.entries[0], "start", 600)?.max, 599);
	// The last finished entry's free end stops at now.
	const e = day("- 09:00 – 09:30 **A** ^a", 10 * 60);
	assert.equal(dragPlan(e, e.entries[0], "end", 600)?.max, 600);
});

test("snapping keeps to five minutes and the plan", () => {
	const plan = { min: 541, max: 659, partner: null };
	assert.equal(snapMinute(602, plan), 600);
	assert.equal(snapMinute(602, plan, 1), 602);
	assert.equal(snapMinute(400, plan), 541);
	assert.equal(snapMinute(700, plan), 659);
});

test("the end of an entry past midnight does not drag (it would be cut at midnight)", () => {
	const d = day("- 23:00 – 01:30 **Sleep** ^s");
	const [s] = d.entries;
	assert.ok(s.until > 24 * 60);
	assert.equal(dragPlan(d, s, "end"), null);
	assert.ok(dragPlan(d, s, "start"), "its start still drags");
});
