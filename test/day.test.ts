import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDoc } from "../src/core/doc";
import { buildDays, newestFirst, resolveEnds, sumDays, keyValues, staleKeys, pathKey } from "../src/core/day";
import { Aliases } from "../src/core/paths";
import { DESIGN_NOTE } from "./notes";

const entries = (text: string, date: string) => parseDoc(text, date).entries;

test("the design note: totals, roll-ups, worth it, running entry closed by the desk's later start", () => {
	const es = entries(DESIGN_NOTE, "2026-12-19");
	const [d] = buildDays(["2026-12-19"], { entries: es, now: { date: "2026-12-19", minute: 21 * 60 } });
	// Sleep 456 + Eating 17 + Homework 118 + Phone 22 + Physics 14:10→19:30 = 320 + desk 45.
	assert.equal(d.entries.find((e) => e.id === "t7k2m9")!.until, 19 * 60 + 30);
	assert.equal(d.entries.find((e) => e.id === "t7k2m9")!.running, false);
	assert.equal(d.total, 456 + 17 + 118 + 22 + 320 + 45);
	assert.equal(d.rolled.get("school"), 118 + 320);
	assert.equal(d.rolled.get("school/math"), 118);
	assert.equal(d.rolled.get("body"), 456 + 17);
	assert.equal(d.names.get("school/math/homework"), "School/Math/Homework");
	assert.equal(d.good, 118 + 45);
	assert.equal(d.rated, 17 + 118 + 22 + 45);
	// (3*17 + 5*118 + 1*22 + 4*45) / 202 = 4.2
	assert.equal(d.rating, 4.2);
	// The sleep line starts this day at 23:12 (an entry lives in the day it started), so the gaps are
	// 09:25–14:10 (285) and 20:15–23:12 (177).
	assert.deepEqual(d.gaps, [{ start: 9 * 60 + 25, end: 14 * 60 + 10 }, { start: 20 * 60 + 15, end: 23 * 60 + 12 }]);
	assert.equal(d.untracked, 285 + 177);
});

test("the newest open entry runs until now; with no now it counts zero", () => {
	const es = entries("%% hours phone %%\n- 14:10 – **A** ^a\n%% /hours phone %%\n", "2026-12-19");
	const [d] = buildDays(["2026-12-19"], { entries: es, now: { date: "2026-12-19", minute: 15 * 60 } });
	assert.equal(d.entries[0].running, true);
	assert.equal(d.total, 50);
	const [z] = buildDays(["2026-12-19"], { entries: es });
	assert.equal(z.total, 0);
});

test("an entry running since yesterday counts on yesterday and covers this morning", () => {
	const y = entries("%% hours phone %%\n- 22:00 – **Body/Sleep** ^s\n%% /hours phone %%\n", "2026-12-18");
	const t = entries("%% hours phone %%\n- 07:00 – 08:00 **Eat** ^e\n%% /hours phone %%\n", "2026-12-19");
	const [dy, dt] = buildDays(["2026-12-18", "2026-12-19"], { entries: [...y, ...t], now: { date: "2026-12-19", minute: 9 * 60 } });
	assert.equal(dy.total, 9 * 60, "22:00 to 07:00 next day");
	assert.equal(dt.total, 60);
	assert.deepEqual(dt.gaps, [{ start: 8 * 60, end: 9 * 60 }], "the night is covered; only after 8:00 is a gap");
});

test("open entries from two devices: each closes at the next start from any device", () => {
	const phone = entries("%% hours phone %%\n- 09:00 – **A** ^a\n%% /hours phone %%\n", "2026-12-19");
	const desk = entries("%% hours desk %%\n- 10:00 – **B** ^b\n%% /hours desk %%\n", "2026-12-19");
	const ends = resolveEnds({ entries: [...desk, ...phone], now: { date: "2026-12-19", minute: 11 * 60 } });
	assert.deepEqual(ends.map((e) => [e.id, e.until, e.running]), [["a", 600, false], ["b", 660, true]]);
});

test("an open entry with a later start on the next day closes there", () => {
	const a = entries("%% hours phone %%\n- 23:00 – **A** ^a\n%% /hours phone %%\n", "2026-12-18");
	const b = entries("%% hours desk %%\n- 01:00 – 02:00 **B** ^b\n%% /hours desk %%\n", "2026-12-19");
	const ends = resolveEnds({ entries: [...a, ...b] });
	assert.equal(ends[0].until, 1440 + 60);
});

test("aliases: old names count under the new path, children included", () => {
	const es = entries("%% hours phone %%\n- 08:00 – 09:00 **Mix eating ect** ^a\n- 09:00 – 09:30 **Old/Sub** ^b\n%% /hours phone %%\n", "d");
	const al = new Aliases([
		{ path: "Body/Eating", colour: "", goal: "", keywords: [], aliases: ["Mix eating ect"], archived: false },
		{ path: "New", colour: "", goal: "", keywords: [], aliases: ["Old"], archived: false },
	]);
	const [d] = buildDays(["d"], { entries: es, aliases: al });
	assert.equal(d.rolled.get("body/eating"), 60);
	assert.equal(d.rolled.get("body"), 60);
	assert.equal(d.rolled.get("new/sub"), 30);
	assert.equal(d.entries[0].path, "Mix eating ect", "the text stays as written");
	assert.equal(d.entries[0].shown, "Body/Eating");
});

test("an empty day has zero everything and no gaps", () => {
	const [d] = buildDays(["2026-12-19"], { entries: [] });
	assert.equal(d.total, 0);
	assert.equal(d.rating, null);
	assert.deepEqual(d.gaps, []);
});

test("overlapping closed entries from two devices both count; gaps use the union", () => {
	const es = [...entries("%% hours phone %%\n- 09:00 – 10:00 **A** ^a\n%% /hours phone %%\n", "d"), ...entries("%% hours desk %%\n- 09:30 – 10:30 **B** ^b\n- 11:00 – 11:10 **C** ^c\n%% /hours desk %%\n", "d")];
	const [d] = buildDays(["d"], { entries: es });
	assert.equal(d.total, 130);
	assert.deepEqual(d.gaps, [{ start: 630, end: 660 }]);
});

test("summing days: totals and average rating per path", () => {
	const es = [...entries("%% hours p %%\n- 09:00 – 10:00 **School** ★5 ^a\n%% /hours p %%\n", "2026-12-18"), ...entries("%% hours p %%\n- 09:00 – 11:00 **School/Math** ★2 ^b\n- 12:00 – 12:30 **Phone** ^c\n%% /hours p %%\n", "2026-12-19")];
	const days = buildDays(["2026-12-18", "2026-12-19"], { entries: es });
	const s = sumDays(days);
	assert.equal(s.total, 210);
	assert.equal(s.rolled.get("school"), 180);
	const r = s.ratings.get("school")!;
	assert.equal(Math.round((r.sum / r.min) * 10) / 10, 3);
	assert.equal(s.good, 60);
	assert.equal(s.rating, 3);
});

test("front matter values: fixed keys, depth, rounding, a path named like a fixed key", () => {
	const es = entries("%% hours p %%\n- 09:00 – 10:07 **School/Math** ★5 ^a\n- 10:07 – 10:20 **Total** ^b\n%% /hours p %%\n", "d");
	const [d] = buildDays(["d"], { entries: es });
	const v = keyValues(d, { prefix: "time-", keys: ["total", "untracked", "good", "rating", "paths"], depth: 1, rounding: 5 });
	assert.deepEqual([...v.entries()], [["time-total", 80], ["time-untracked", 0], ["time-good", 65], ["time-rating", 5], ["time-school", 65], ["time-total-path", 15]]);
	const v2 = keyValues(d, { prefix: "t_", keys: ["paths"], depth: 2, rounding: 1 });
	assert.deepEqual([...v2.entries()], [["t_school", 67], ["t_school-math", 67], ["t_total-path", 13]]);
	const none = keyValues(buildDays(["d"], { entries: [] })[0], { prefix: "time-", keys: ["rating"], depth: 1, rounding: 1 });
	assert.deepEqual([...none.entries()], [["time-rating", null]]);
});

test("stale keys: only path keys for paths we know, never the person's own keys", () => {
	const fresh = new Map<string, number | null>([["time-total", 10], ["time-school", 10]]);
	const st = staleKeys(["time-total", "time-school", "time-phone", "time-zone", "m_log"], fresh, ["School", "Phone"], { prefix: "time-", keys: ["paths"], depth: 1, rounding: 1 });
	assert.deepEqual(st, ["time-phone"]);
	assert.equal(pathKey("Body Care/Eat", "time-"), "time-body-care-eat");
});

test("newestFirst: running entry on top, then newer to older, each gap between its neighbours", () => {
	const text = [
		"# Time",
		"%% hours phone %%",
		"- 04:50 – 04:52 **School** ^a1",
		"- 04:53 – 05:56 **School/Math** ^a2",
		"- 06:03 – 06:47 **Food** ^a3",
		"- 08:10 – **School** ^a4",
		"%% /hours phone %%",
		"",
	].join("\n");
	const [d] = buildDays(["2026-12-20"], { entries: entries(text, "2026-12-20"), now: { date: "2026-12-20", minute: 8 * 60 + 30 } });
	const order = newestFirst(d.entries, d.gaps, 5).map((x) => ("id" in x ? x.id : `gap ${x.start}-${x.end}`));
	// 04:52–04:53 (1 min) is left out; 05:56–06:03 and 06:47–08:10 sit between their neighbours.
	assert.deepEqual(order, ["a4", `gap ${6 * 60 + 47}-${8 * 60 + 10}`, "a3", `gap ${5 * 60 + 56}-${6 * 60 + 3}`, "a2", "a1"]);
	assert.equal(d.entries.find((e) => e.id === "a4")!.running, true);
	// Every gap shows when no minimum is given.
	assert.equal(newestFirst(d.entries, d.gaps).length, 4 + d.gaps.length);
});

test("newestFirst: an entry and a gap starting the same minute put the entry first", () => {
	const out = newestFirst([{ id: "e", start: 60 }], [{ start: 60, end: 90 }]);
	assert.deepEqual(out.map((x) => ("id" in x ? "entry" : "gap")), ["entry", "gap"]);
});
