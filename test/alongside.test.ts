// A port of ObsiTime's AlongsideTest (the parts before learned setup).
import { test } from "node:test";
import assert from "node:assert/strict";
import { alongsideLine, findRun, isAlongside, runMinutes, stopRun, writable, type AlongDone, type AlongRun } from "../src/core/alongside";
import { findOverlaps } from "../src/core/overlaps";
import { emptyRow } from "../src/core/shared";
import { day, e, hm } from "./fixtures";

const d = "2027-03-10";
const rows = new Map([["podcast", { ...emptyRow("Podcast"), alongside: true }]]);

test("alongside: a path and those under it run alongside", () => {
	assert.ok(isAlongside("Podcast", rows));
	assert.ok(isAlongside("Podcast/History", rows));
	assert.ok(!isAlongside("Driving", rows));
	const r: AlongRun = { path: "Podcast/History", date: d, start: hm(8) };
	assert.equal(findRun([r], "podcast/history"), r);
});

test("alongside: stopping keeps what ran unless too short", () => {
	const r: AlongRun = { path: "Podcast", date: d, start: hm(8, 10) };
	assert.deepEqual(stopRun(r, d, hm(8, 40), 1), { path: "Podcast", date: d, start: hm(8, 10), end: hm(8, 40) });
	assert.equal(stopRun({ path: "Podcast", date: d, start: hm(23) }, "2027-03-11", hm(0, 30), 1)!.end, hm(24) + hm(0, 30));
	assert.equal(stopRun(r, d, hm(8, 13), 5), null);
	assert.notEqual(stopRun(r, d, hm(8, 15), 5), null);
	assert.equal(stopRun(r, d, hm(8, 10), 1), null);
	assert.equal(runMinutes(r, d, hm(8, 40)), 30);
});

test("alongside: waits while an earlier run is open", () => {
	const w: AlongDone = { path: "Podcast", date: d, start: hm(8, 10), end: hm(8, 40) };
	assert.ok(writable(w, null, null));
	assert.ok(!writable(w, d, hm(8)), "Driving since 08:00 still runs");
	assert.ok(writable(w, d, hm(8, 45)), "a later start is not cut by it");
	assert.ok(writable(w, "2027-03-11", hm(0, 5)));
	assert.ok(!writable(w, "2027-03-09", hm(23)));
});

test("alongside: both count and the overlap is not flagged", () => {
	const x = day(d, [e(d, "drive", hm(8), hm(9), "Driving"), e(d, "pod", hm(8, 10), hm(8, 40), "Podcast")]);
	assert.equal(x.total, 90);
	assert.equal(findOverlaps(x, undefined, (p) => isAlongside(p, rows)).length, 0);
	assert.equal(findOverlaps(x).length, 1);
	const twice = day(d, [e(d, "a", hm(8), hm(9), "Podcast"), e(d, "b", hm(8, 30), hm(9, 30), "Podcast")]);
	assert.equal(findOverlaps(twice, undefined, (p) => isAlongside(p, rows)).length, 1, "the same alongside path twice is still a mistake");
	assert.equal(alongsideLine([x], (p) => isAlongside(p, rows)), "30m alongside other paths");
	assert.equal(alongsideLine([x], () => false), null);
});
