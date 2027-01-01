// A port of ObsiTime's DayReviewTest and the missed-block half of CountsForTest: only a missed block (not kept, not
// moved, over by now) carries the "Cleaning filled Daily tasks" offer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { missedBlocks, outside, reviewBlocks } from "../src/core/dayReview";
import { countsForEvidence } from "../src/core/learned";
import { emptyRow } from "../src/core/shared";
import type { PathRow } from "../src/core/paths";
import type { PlanItem } from "../src/core/plan";
import { day, e, hm } from "./fixtures";

const date = "2026-12-30";
const item = (a: number, b: number, path: string): PlanItem => ({ start: a, end: b, path, critical: false, done: false });
const st = (plan: PlanItem[], d: ReturnType<typeof day> | null, now: number | null = null, rows = new Map<string, PathRow>()) => reviewBlocks(plan, d, now, rows).map((b) => b.status);

test("day review: kept, moved, missed and ahead as on the phone", () => {
	assert.deepEqual(st([item(hm(9), hm(10), "School/Math")], day(date, [e(date, "1", hm(9, 30), hm(10), "School/Math")])), ["kept"]);
	const moved = reviewBlocks([item(hm(9), hm(10), "School/Math")], day(date, [e(date, "1", hm(14), hm(15), "School/Math")]))[0];
	assert.equal(moved.status, "moved");
	assert.equal(moved.movedTo, hm(14));
	assert.equal(moved.elsewhere, 30);
	assert.deepEqual(st([item(hm(9), hm(10), "School")], day(date, [e(date, "1", hm(16), hm(17), "School/Math")])), ["moved"], "a child path counts");
	assert.deepEqual(st([item(hm(9), hm(10), "School/Math")], day(date, [e(date, "1", hm(9), hm(10), "Reading")])), ["missed"]);
	const ab = [item(hm(9), hm(10), "A"), item(hm(20), hm(21), "B")];
	const dA = day(date, [e(date, "1", hm(9), hm(10), "A")]);
	assert.deepEqual(st(ab, dA, hm(19)), ["kept", "ahead"]);
	assert.deepEqual(st(ab, dA), ["kept", "missed"], "once the day is over");
	const two = [item(hm(9), hm(10), "Math"), item(hm(11), hm(12), "Math")];
	assert.deepEqual(st(two, day(date, [e(date, "1", hm(15), hm(15, 30), "Math")])), ["moved", "missed"], "moved time is not counted twice");
	assert.deepEqual(st(two, day(date, [e(date, "1", hm(11), hm(12), "Math")])), ["missed", "kept"], "time inside another block is not moved");
	assert.deepEqual(st([item(hm(9), hm(10), "A")], null), ["missed"]);
	assert.deepEqual(outside(9, 14, [[10, 12]]), [[9, 10], [12, 14]]);
	assert.deepEqual(outside(10, 12, [[9, 13]]), []);
});

test("day review: only a missed block asks to count another path for it", () => {
	const block = item(hm(10), hm(11), "Daily tasks");
	const cleaningDay = day(date, [e(date, "a", hm(10), hm(10, 50), "Home/Cleaning")]);
	const none = new Map<string, PathRow>();
	const counts = new Map<string, PathRow>([["home/cleaning", { ...emptyRow("Home/Cleaning"), countsFor: ["Daily tasks"] }]]);
	const off = () => false;
	const offer = (d: typeof cleaningDay, rows = none, now: number | null = null) => {
		const m = missedBlocks([block], d, now, rows, off);
		return m.length ? countsForEvidence(m[0], d, rows, off, () => false) : null;
	};
	assert.equal(offer(cleaningDay)?.text, "Cleaning filled Daily tasks. Count it?");
	assert.equal(offer(cleaningDay, counts), null, "kept once it counts");
	assert.equal(offer(cleaningDay, none, hm(10, 30)), null, "a block still to come is not missed");
	// Daily tasks got its time later: the block moved, so Cleaning in its window is no evidence.
	const later = day(date, [e(date, "a", hm(10), hm(10, 50), "Home/Cleaning"), e(date, "b", hm(14), hm(15), "Daily tasks")]);
	assert.equal(offer(later), null);
	// Off the clock blocks leave the review.
	assert.deepEqual(missedBlocks([item(hm(0), hm(7), "Sleep")], null, null, none, (p) => p === "Sleep"), []);
});

test("learned offers: after Yes the row says what changed and where it lives", async () => {
	const { offerDone } = await import("../src/core/learned");
	assert.equal(offerDone({ id: "x", kind: "counts-for", text: "", path: "Home/Cleaning", target: "Daily tasks", days: 1 }), "Cleaning counts for Daily tasks. Change it in Cleaning's menu.");
	assert.equal(offerDone({ id: "x", kind: "goal", text: "", path: "Exercise", days: 1 }), "Goal set. Change it in Exercise's menu.");
	assert.equal(offerDone({ id: "x", kind: "break-after", text: "", days: 1 }), "Set. In Settings › Hours.");
});
