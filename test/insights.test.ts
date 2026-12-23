import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDoc, type DocEntry } from "../src/core/doc";
import { buildDays, type Day } from "../src/core/day";
import { goalHits, goalStreak, hitsWords, parseGoal, progressOver, streakWords } from "../src/core/goals";
import { pathYear, weekColumns, yearWords } from "../src/core/year";
import { compareRanges, compareWords, priorOf, signed, stepBack } from "../src/core/compare";
import { parseShift, shiftEdit, shiftLabel, shiftWords } from "../src/core/bulk";
import { clockDistance, clockMedian, dueSlot, learnUsual, longAfter, usualEnd, usualLength, usualWhy } from "../src/core/usual";
import { dateOfFilter, hasWord, isEmptySearch, matchesSearch, parseSearch, searchesAllTime } from "../src/core/query";
import { readRows, setRow, emptyRow } from "../src/core/shared";
import { Lines } from "../src/core/text";
import { summaryMarkdown } from "../src/core/summary";
import { addDays, dateRange } from "../src/core/time";

/** Entries of one date from line bodies (the ObsiTime line format). */
const entriesOf = (date: string, body: string): DocEntry[] => parseDoc(`%% hours desk %%\n${body}\n%% /hours desk %%\n`, date).entries;

/** Days from a map of date → lines, built together so open entries close at the next start. */
function daysOf(map: Record<string, string>, now: { date: string; minute: number }): Day[] {
	const entries = Object.entries(map).flatMap(([d, b]) => entriesOf(d, b));
	const dates = Object.keys(map).sort();
	return buildDays(dates, { entries, now });
}

/** `n` days ending on `last`, each with `lines(date)`. */
function run(last: string, n: number, lines: (date: string, i: number) => string, now = { date: last, minute: 23 * 60 }): Day[] {
	const map: Record<string, string> = {};
	dateRange(addDays(last, 1 - n), last).forEach((d, i) => (map[d] = lines(d, i)));
	return daysOf(map, now);
}

// ------------------------------------------------------------------ Goals: hits and runs

test("goal hits count the days reached, leave today open until it is, and skip other weekdays", () => {
	const g = parseGoal("1h day Mon-Fri")!;
	// Mon 2026-12-14 … Sun 2026-12-20; reading 1h on Mon, Tue, Thu; 30m on Wed; today Fri at 30m.
	const mins: Record<string, number> = { "2026-12-14": 60, "2026-12-15": 60, "2026-12-16": 30, "2026-12-17": 60, "2026-12-18": 30 };
	const days = run("2026-12-18", 5, (d) => (mins[d] ? `- 08:00 – ${mins[d] === 60 ? "09:00" : "08:30"} **Read** ^r${d.slice(-2)}` : ""), { date: "2026-12-18", minute: 12 * 60 });
	const h = goalHits(g, "Read", days, "2026-12-18")!;
	assert.deepEqual([h.hit, h.of], [3, 4], "today is still open");
	assert.equal(hitsWords(h), "Hit 3 of 4 days");
});

test("a limit passed today counts as missed at once; empty days do not count for a limit", () => {
	const g = parseGoal("≤ 1h day")!;
	const days = daysOf({
		"2026-12-16": "- 08:00 – 08:30 **Phone** ^a",
		"2026-12-17": "",
		"2026-12-18": "- 08:00 – 10:00 **Phone** ^b",
	}, { date: "2026-12-18", minute: 11 * 60 });
	const h = goalHits(g, "Phone", days, "2026-12-18")!;
	assert.deepEqual([h.hit, h.of], [1, 2]);
	assert.equal(hitsWords(h), "Kept on 1 of 2 days");
	assert.equal(goalStreak(g, "Phone", days, "2026-12-18"), 0, "passed today breaks the run");
});

test("a daily run counts back over the goal's weekdays and includes today once reached", () => {
	const g = parseGoal("30m day weekdays")!;
	// Fri 2026-12-11 … Mon 2026-12-21 (today), 30m every weekday, nothing at weekends.
	const days = run("2026-12-21", 11, (d) => {
		const wd = new Date(d + "T12:00").getDay();
		return wd === 0 || wd === 6 ? "" : `- 07:00 – 07:30 **Read** ^x${d.slice(-2)}`;
	});
	assert.equal(goalStreak(g, "Read", days, "2026-12-21"), 7, "Fri + 5 weekdays + today, the weekend skipped");
	assert.equal(streakWords(g, 7), "7 days in a row");
	assert.equal(streakWords(g, 1), null);
});

test("today not reached yet neither adds to nor breaks a run", () => {
	const g = parseGoal("30m day")!;
	const days = run("2026-12-21", 4, (d, i) => (i < 3 ? `- 07:00 – 07:30 **Read** ^y${d.slice(-2)}` : `- 07:00 – 07:10 **Read** ^y${d.slice(-2)}`));
	assert.equal(goalStreak(g, "Read", days, "2026-12-21"), 3);
});

test("weekly goals run by whole weeks; the week still running counts once reached", () => {
	const g = parseGoal("2h week")!;
	// Three weeks from Mon 2026-11-30; 2h on each Monday, today Mon 2026-12-21 at 1h.
	const days = run("2026-12-21", 22, (d) => {
		const wd = new Date(d + "T12:00").getDay();
		if (wd !== 1) return "";
		return d === "2026-12-21" ? "- 08:00 – 09:00 **Gym** ^g" : `- 08:00 – 10:00 **Gym** ^g${d.slice(-2)}`;
	});
	assert.equal(goalStreak(g, "Gym", days, "2026-12-21"), 3);
	const h = goalHits(g, "Gym", days, "2026-12-21")!;
	assert.deepEqual([h.hit, h.of], [3, 3], "this week is still open");
	assert.equal(hitsWords(h), "Hit 3 of 3 weeks");
});

test("progress over a range scales week goals and counts only a daily goal's weekdays", () => {
	const days = run("2026-12-20", 7, (d) => `- 08:00 – 09:00 **Read** ^p${d.slice(-2)}`);
	assert.deepEqual(progressOver(parseGoal("30m day Mon-Fri")!, "Read", days), { done: 300, target: 150 });
	assert.deepEqual(progressOver(parseGoal("7h week")!, "Read", days), { done: 420, target: 420 });
	assert.equal(progressOver(parseGoal("1h day sun")!, "Read", days.slice(0, 6)), null, "no Sunday in the range");
});

// ------------------------------------------------------------------ Year

test("a path's year: fills, days, the longest run and the run going now", () => {
	const days = daysOf({
		"2026-01-01": "- 08:00 – 09:00 **Read** ^a",
		"2026-01-02": "- 08:00 – 08:30 **Read** ^b",
		"2026-01-05": "- 08:00 – 10:00 **Read/Book** ^c",
		"2026-01-06": "- 08:00 – 08:10 **Read** ^d",
		"2026-01-07": "- 08:00 – 09:00 **Gym** ^e",
	}, { date: "2026-01-07", minute: 900 });
	const y = pathYear(days, 2026, "2026-01-07", "Read");
	assert.equal(y.cells.length, 7);
	assert.equal(y.days, 4);
	assert.equal(y.minutes, 220);
	assert.equal(y.longest, 2);
	assert.equal(y.current, 2, "today has no reading yet, so the run up to yesterday still counts");
	assert.equal(y.cells[4].fill, 1, "the busiest day is full");
	assert.equal(y.cells[2].fill, 0);
	assert.ok(Math.abs(y.cells[1].fill - 0.6) < 1e-9, "half the top day is part full");
	const all = pathYear(days, 2026, "2026-01-07", "");
	assert.equal(all.days, 5, "no path is everything tracked");
	assert.equal(all.current, 3);
	assert.equal(yearWords(all), "5 days · 4h 40m · best run 3 days");
	const goal = pathYear(days, 2026, "2026-01-07", "Read", 30);
	assert.equal(goal.cells[1].fill, 1, "reaching the daily goal fills the cell");
});

test("the current run skips an empty today, and the year grid lines up with the weekday", () => {
	const days = daysOf({ "2026-12-20": "- 08:00 – 09:00 **Read** ^a", "2026-12-21": "- 08:00 – 09:00 **Read** ^b", "2026-12-22": "" }, { date: "2026-12-22", minute: 600 });
	assert.equal(pathYear(days, 2026, "2026-12-22", "Read").current, 2);
	assert.deepEqual(pathYear(days, 2027, "2026-12-22", "Read").cells, [], "a year not begun is empty");
	// 2026-01-01 is a Thursday: three blanks before it in a Monday-first grid.
	const cols = weekColumns(pathYear([], 2026, "2026-01-10", "").cells, 1);
	assert.deepEqual(cols[0].slice(0, 3), [null, null, null]);
	assert.equal(cols[0][3]?.date, "2026-01-01");
	assert.equal(cols[1][0]?.date, "2026-01-05");
});

// ------------------------------------------------------------------ Compare

test("a week still running is held against last week up to the same weekday and minute", () => {
	const r = { kind: "week" as const, from: "2026-12-21", to: "2026-12-27" };
	const { prior, cut } = priorOf(r, "2026-12-23", 12 * 60);
	assert.deepEqual(prior, { kind: "week", from: "2026-12-14", to: "2026-12-16" });
	assert.deepEqual(cut, { date: "2026-12-16", minute: 720 });
	const before = daysOf({
		"2026-12-14": "- 08:00 – 10:00 **School** ^a",
		"2026-12-16": "- 11:00 – 13:00 **School** ^b\n- 13:00 – 15:00 **Gym** ^c",
		"2026-12-18": "- 08:00 – 12:00 **School** ^d",
	}, { date: "2026-12-23", minute: 720 });
	const now = daysOf({ "2026-12-21": "- 08:00 – 12:00 **School** ^e", "2026-12-23": "- 08:00 – 09:00 **Read** ^f" }, { date: "2026-12-23", minute: 720 });
	const c = compareRanges(r, now, before, "2026-12-23", 720);
	assert.equal(c.before, 180, "2h on Monday and only 11:00 to 12:00 on Wednesday");
	assert.equal(c.now, 300);
	assert.equal(c.partial, true);
	assert.deepEqual(c.changes.map((x) => [x.path, x.now - x.before]), [["Read", 60], ["School", 60]]);
	assert.equal(compareWords(c, r, "2026-12-23"), "2h more than last week by now");
	assert.equal(signed(-40), "-40m");
});

test("a range that is over compares with the whole one before; small moves are about the same", () => {
	assert.deepEqual(stepBack({ kind: "month", from: "2026-03-01", to: "2026-03-31" }), { kind: "month", from: "2026-02-01", to: "2026-02-28" });
	const r = { kind: "day" as const, from: "2026-12-20", to: "2026-12-20" };
	assert.equal(priorOf(r, "2026-12-23", 600).cut, null);
	const a = daysOf({ "2026-12-19": "- 08:00 – 10:00 **X** ^a" }, { date: "2026-12-23", minute: 600 });
	const b = daysOf({ "2026-12-20": "- 08:00 – 10:10 **X** ^b" }, { date: "2026-12-23", minute: 600 });
	const c = compareRanges(r, b, a, "2026-12-23", 600);
	assert.equal(compareWords(c, r, "2026-12-23"), "About the same as the day before");
	assert.equal(compareWords(compareRanges(r, b, [], "2026-12-23", 600), r, "2026-12-23"), null, "nothing before: nothing to say");
});

// ------------------------------------------------------------------ Bulk shift

test("a shift keeps each length, gives an open-ended entry its end, and never leaves the day or passes now", () => {
	const days = daysOf({ "2026-12-21": "- 00:10 – 00:40 **A** ^a\n- 09:00 – **B** ^b\n- 10:00 – 11:00 **C** ^c\n- 23:50 – **D** ^d" }, { date: "2026-12-22", minute: 600 });
	const [a, b, c, d] = days[0].entries;
	assert.deepEqual(shiftEdit(c, 15), { start: 615, end: 675 });
	assert.deepEqual(shiftEdit(b, -30), { start: 510, end: 570 }, "closed by the next start: it gets an end");
	assert.equal(shiftEdit(a, -15), null, "would go before midnight");
	assert.equal(shiftEdit(d, 15), null, "would start past 23:59");
	assert.equal(shiftEdit(c, 0), null);
	const today = daysOf({ "2026-12-22": "- 09:00 – 09:30 **E** ^e\n- 09:40 – **F** ^f" }, { date: "2026-12-22", minute: 600 })[0].entries;
	assert.equal(shiftEdit(today[0], 45, "2026-12-22", 600), null, "would end after now");
	assert.deepEqual(shiftEdit(today[1], -10, "2026-12-22", 600), { start: 570, end: null }, "a running entry moves its start only");
});

test("shift amounts read the way people type them", () => {
	assert.equal(parseShift("-15"), -15);
	assert.equal(parseShift("+1h"), 60);
	assert.equal(parseShift("20m earlier"), -20);
	assert.equal(parseShift("1h 30m later"), 90);
	assert.equal(parseShift("1.5h"), 90);
	assert.equal(parseShift("soon"), null);
	assert.equal(shiftLabel(-60), "-1h");
	assert.equal(shiftWords(3, 15, 1), "3 moved 15m later, 1 left as is");
	assert.equal(shiftWords(1, -60, 0), "Moved 1h earlier");
});

// ------------------------------------------------------------------ Usual times and lengths

test("usual times: the same weekday at about the same time, three times or more", () => {
	// Five Tuesdays before 2026-12-22, reading at about 19:30 on four of them.
	const map: Record<string, string> = {};
	const at = ["19:20", "19:35", "19:30", "", "19:40"];
	at.forEach((t, i) => {
		const d = addDays("2026-12-22", -7 * (i + 1));
		map[d] = t ? `- ${t} – 20:30 **Read** ^r${i}\n- 08:00 – 09:00 **Work** ^w${i}` : "- 08:00 – 09:00 **Work** ^w${i}";
	});
	const days = daysOf(map, { date: "2026-12-22", minute: 600 });
	const slots = learnUsual(days, "2026-12-22");
	const read = slots.find((s) => s.path === "Read")!;
	assert.ok(read, "reading is usual");
	assert.equal(read.hits, 4);
	assert.equal(read.seen, 5);
	assert.ok(clockDistance(read.minute, 19 * 60 + 32) <= 5);
	assert.equal(dueSlot(slots, 19 * 60 + 30, null, null)?.path, "Read");
	assert.equal(dueSlot(slots, 19 * 60 + 30, null, "Read"), null, "not while it runs");
	assert.equal(dueSlot(slots, 15 * 60, null, null)?.path ?? null, null);
	assert.match(usualWhy(read, "2026-12-22"), /^On 4 of the last 5 .+, around 19:3\d$/);
});

test("clock maths works across midnight", () => {
	assert.equal(clockDistance(23 * 60 + 50, 10), 20);
	assert.equal(clockMedian([23 * 60 + 50, 10, 0]), 0);
});

test("usual length: the middle and the long end of finished runs; asks only past nearly all of them", () => {
	const days = daysOf({
		"2026-12-18": "- 08:00 – 08:40 **Math** ^a\n- 09:00 – 09:02 **Math** ^tap",
		"2026-12-19": "- 08:00 – 08:45 **Math** ^b",
		"2026-12-20": "- 08:00 – 08:50 **Math** ^c",
		"2026-12-21": "- 08:00 – 09:00 **Math** ^d\n- 10:00 – **Math** ^run",
	}, { date: "2026-12-21", minute: 12 * 60 });
	const u = usualLength(days, "Math")!;
	assert.deepEqual(u, { median: 45, long: 60, samples: 4 }, "the tap and the running entry do not count");
	assert.equal(longAfter(u), 75);
	assert.equal(usualEnd(u, 50), 45);
	assert.equal(usualEnd(u, 30), null);
	assert.equal(usualLength(days.slice(0, 2), "Math"), null, "too few");
});

// ------------------------------------------------------------------ Search

test("search filters read like the phone's", () => {
	const s = parseSearch('worksheat is:good has:notes -#chill -path:Phone >30m after:7d tag:focus');
	assert.deepEqual(s.words, ["worksheat"]);
	assert.deepEqual(s.is, ["good"]);
	assert.deepEqual(s.has, ["notes"]);
	assert.deepEqual(s.notTags, ["chill"]);
	assert.deepEqual(s.notPaths, ["Phone"]);
	assert.deepEqual(s.tags, ["focus"]);
	assert.equal(s.longer, 30);
	assert.equal(s.after, "7d");
	assert.ok(searchesAllTime(s));
	assert.ok(!searchesAllTime(parseSearch("is:bad")), "a state alone keeps to the dates on screen");
	assert.ok(isEmptySearch(parseSearch("  ")));
});

test("matching folds accents, forgives one slip and applies every filter", () => {
	const e = { shown: "School/Math", path: "School/Math", note: "Worksheet at the café #focus", date: "2026-12-20", rating: 5, running: false, min: 45 };
	const tags = ["focus"];
	const ok = (q: string) => matchesSearch(e, parseSearch(q), tags, "2026-12-22");
	assert.ok(ok("cafe"));
	assert.ok(ok("worksheat"), "one slip in a long word");
	assert.ok(!ok("wrksht"));
	assert.ok(ok("is:good is:rated has:notes has:tags"));
	assert.ok(!ok("is:bad"));
	assert.ok(!ok("-is:good"));
	assert.ok(ok(">30m <1h"));
	assert.ok(!ok(">1h"));
	assert.ok(ok("after:7d before:2026-12-21"));
	assert.ok(!ok("after:yesterday"));
	assert.ok(!ok("-cafe"));
	assert.ok(!ok("-#focus"));
	assert.ok(!ok("-path:School"));
	assert.ok(ok("tag:focus path:school"));
	assert.ok(!hasWord("math", "mathematics"));
	assert.equal(dateOfFilter("2026-12", "2026-12-22"), "2026-12-01");
	assert.equal(dateOfFilter("2w", "2026-12-22"), "2026-12-08");
	assert.equal(dateOfFilter("soon", "2026-12-22"), null);
});

// ------------------------------------------------------------------ Shared file and summary

test("a new path table goes above the phone's Auto track section, not into it", () => {
	const l = new Lines("---\nstorage: daily-note\n---\n\n## Auto track\n\n| When | Track as | Tags | On |\n| ---- | -------- | ---- | -- |\n| ObsiTube channel: X | Learning |  | yes |\n");
	setRow(l, { ...emptyRow("Read"), goal: "≥ 30m day" });
	const text = l.toString();
	assert.ok(text.indexOf("| Path |") < text.indexOf("## Auto track"));
	assert.deepEqual(readRows(text).map((r) => [r.path, r.goal]), [["Read", "≥ 30m day"]]);
	assert.ok(text.includes("| ObsiTube channel: X | Learning |  | yes |"), "the rule line is kept as it was");
});

test("a week summary writes each goal with how far it got and the days it was hit", () => {
	const days = run("2026-12-20", 7, (d, i) => (i % 2 === 0 ? `- 08:00 – 08:30 **Read** ^s${d.slice(-2)}` : ""));
	const md = summaryMarkdown(days, { title: "Tracked the week", ratings: false, goals: [{ path: "Read", goal: parseGoal("30m day")! }], today: "2026-12-20" });
	assert.match(md, /- Goal Read, 30m a day: 2h of 3h 30m, hit 4 of 7 days/);
});
