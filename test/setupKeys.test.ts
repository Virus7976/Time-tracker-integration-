// A port of core TimeSetupKeysTest and the store parts of TimeOffClockTest: the setup keys both apps read from the
// shared settings note, the Alongside, Rate, Ask and Counts for path columns, totals without off-the-clock time,
// totals rounding by scope and min-entry at stop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Lines } from "../src/core/text";
import { keysOf, readFrontmatter } from "../src/core/frontmatter";
import {
	readShared, readRows, setRow, setShared, newSharedFile, DEFAULT_SHARED, emptyRow, SHARED_PATH,
	dayStartMinute, logicalDate, logicalDay, awakeOn, awakeRange, isAwakeAt, breakAfterMinutes, roundsIn, learnsFrom, mayOffer,
	offerId, declineOffer, undeclineOffer, hasDeclined, dayOffSpan, expandDaysOff, isDayOff, setDayOff, rateOf, rateText, weekStartDay,
	type Shared,
} from "../src/core/shared";
import { fillsBlock, keyOf, type PathRow } from "../src/core/paths";
import { isAwake } from "../src/core/nudge";
import { MemVault, Clock, makeStore, DAILY_JSON, DESK_WRITES } from "./helpers";

const DESIGN_SETTINGS = `---
storage: daily-note          # daily-note | month | year
folder: Obsi/ObsiTime        # for month/year files
daily-heading: Time
create-daily: true
totals: true
totals-writer: phone
key-prefix: time-
key-depth: 1
keys: [total, untracked, good, rating, paths]
rounding: 1                  # minutes: 1 | 5 | 15
list-entries: true           # false = no lines, totals only
rating: faces                # faces (3) | stars (5) | off
ask: over-10-min             # every-stop | over-10-min | end-of-day | never
mode: every-minute           # every-minute | normal
awake: "06:30-22:30"
days-off: [2026-12-25, 2026-12-26]
devices: { phone: America/Edmonton, desk: America/Edmonton }
tags: [hours-settings]
---
| Path | Colour | Goal | Keywords | Old names |
| ---- | ------ | ---- | -------- | --------- |
| School | #4C7BD9 | ≥ 4h day Mon-Fri | sch | |
| Body | #2FA36B | | | |
| Body/Eating | | | eat food | Mix eating ect |
| Body/Sleep | | ≥ 8h day | bed | |
| Phone | #D9534F | ≤ 1h day | yt | |
`;

const ALL = `---
storage: month # keep me
week-start: sun
day-starts: "04:00"
awake: 07:00-23:00
awake-fri: "08:00-01:30"
awake-sat: 10:00-02:00
awake-sun: soon
min-entry: 5
rounding-scope: export
break-after: 90
ask-details: stop
learn-from: 2027-01-01 # fresh start
declined-offers: [off-the-clock:body/sleep, goal:math]
days-off: [2026-12-25, 2027-01-02..2027-01-09]
my-own-key: hello   # mine
devices: { phone: UTC }
---
Some words the user wrote.

| Path | Colour | Goal | Rate | Notes | Alongside |
| --- | --- | --- | --- | --- | --- |
| Work | #112233 |  | 25 | client A |  |
| Music |  |  |  | practice | yes |
`;

const S = (o: Partial<Shared>): Shared => ({ ...DEFAULT_SHARED, ...o });

test("setup keys: absent keys change nothing", () => {
	const s = readShared("");
	assert.equal(s.weekStart, "mon");
	assert.equal(weekStartDay(s), 1);
	assert.equal(s.dayStarts, "00:00");
	assert.equal(dayStartMinute(s), 0);
	assert.deepEqual(s.awakeDays, {});
	assert.equal(s.minEntry, 1);
	assert.equal(s.roundingScope, "totals");
	assert.equal(s.breakAfter, 0);
	assert.equal(breakAfterMinutes(s), null);
	assert.equal(s.askDetails, "evening");
	assert.equal(s.learnFrom, "");
	assert.ok(learnsFrom(s, "1999-01-01"));
	assert.deepEqual(s.declinedOffers, []);
	assert.equal(logicalDate(s, "2027-03-14", 0), "2027-03-14", "no day boundary shift");
	assert.equal(logicalDate(s, "2027-03-13", 1439), "2027-03-13");
});

test("setup keys: reads every key", () => {
	const s = readShared(ALL);
	assert.equal(s.storage, "month");
	assert.equal(s.weekStart, "sun");
	assert.equal(weekStartDay(s), 0);
	assert.equal(s.dayStarts, "04:00");
	assert.equal(dayStartMinute(s), 240);
	assert.deepEqual(s.awakeDays, { fri: "08:00-01:30", sat: "10:00-02:00" }, "a bad weekday value is skipped");
	assert.equal(s.minEntry, 5);
	assert.equal(s.roundingScope, "export");
	assert.equal(breakAfterMinutes(s), 90);
	assert.equal(s.askDetails, "stop");
	assert.equal(s.learnFrom, "2027-01-01");
	assert.deepEqual(s.declinedOffers, ["off-the-clock:body/sleep", "goal:math"]);
	assert.deepEqual(s.daysOff, ["2026-12-25", "2027-01-02..2027-01-09"]);
});

test("setup keys: wrong values fall back", () => {
	const s = readShared("---\nweek-start: tue\nday-starts: 25:00\nmin-entry: 3\nrounding-scope: never\nbreak-after: 45\nawake-mon: 9-5\nask-details: always\n---\n");
	assert.equal(s.weekStart, "mon");
	assert.equal(s.dayStarts, "00:00");
	assert.equal(s.minEntry, 1);
	assert.equal(s.roundingScope, "totals");
	assert.equal(breakAfterMinutes(s), null);
	assert.deepEqual(s.awakeDays, {});
	assert.equal(s.askDetails, "evening");
});

test("setup keys: ask-details values", () => {
	assert.equal(readShared("---\nask-details: off\n---\n").askDetails, "off");
	assert.equal(readShared("---\nask-details: stop\n---\n").askDetails, "stop");
	assert.equal(readShared("---\nask-details: evening\n---\n").askDetails, "evening");
	assert.equal(readShared("---\nask: every-stop\n---\n").askDetails, "evening", "the rating's ask key is separate");
});

test("setup keys: learn-from (fresh start)", () => {
	const s = readShared("---\nlearn-from: 2027-01-10\n---\n");
	assert.equal(s.learnFrom, "2027-01-10");
	assert.ok(!learnsFrom(s, "2027-01-09"));
	assert.ok(learnsFrom(s, "2027-01-10"));
	assert.ok(learnsFrom(s, "2027-02-01"));
	assert.ok(!learnsFrom(s, "2026-12-31"));
	assert.ok(!learnsFrom(s, "someday"), "an unreadable date is not learned from after a fresh start");
	assert.ok(learnsFrom(DEFAULT_SHARED, "someday"));
	assert.equal(readShared("---\nlearn-from:\n---\n").learnFrom, "", "blank = all history");
	assert.equal(readShared('---\nlearn-from: ""\n---\n').learnFrom, "");
	assert.equal(readShared("---\nlearn-from: soon\n---\n").learnFrom, "");
	const l = new Lines("---\nlearn-from: 2027-01-10\n---\n");
	setShared(l, "learnFrom", "");
	assert.equal(l.toString(), '---\nlearn-from: ""\n---\n');
});

test("setup keys: declined offers", () => {
	assert.equal(offerId(" Off the clock:Body/Sleep "), "off-the-clock:body/sleep");
	assert.equal(offerId("a, [b]"), "a-b");
	let list = declineOffer([], "Goal:Math");
	assert.deepEqual(list, ["goal:math"]);
	assert.deepEqual(declineOffer(list, "goal:MATH"), list, "added once");
	list = declineOffer(list, "day-starts:04:00");
	assert.deepEqual(list, ["goal:math", "day-starts:04:00"]);
	assert.equal(offerId("  "), "");
	assert.deepEqual(declineOffer(list, " "), list, "an empty id is never stored");
	const s = S({ declinedOffers: list });
	assert.ok(hasDeclined(s, "Goal:Math"));
	assert.ok(!hasDeclined(s, "goal:reading"));
	assert.ok(!hasDeclined(s, ""));
	assert.deepEqual(undeclineOffer(list, "goal:math"), ["day-starts:04:00"]);
	const l = new Lines("---\nstorage: month\n---\n");
	setShared(l, "declinedOffers", list);
	assert.equal(l.toString(), "---\nstorage: month\ndeclined-offers: [goal:math, day-starts:04:00]\n---\n");
	assert.deepEqual(readShared(l.toString()).declinedOffers, list);
	assert.ok(hasDeclined(readShared("---\ndeclined-offers:\n  - goal:math\n---\n"), "goal:math"), "a block list reads too");
});

test("setup keys: week-start values", () => {
	assert.equal(readShared("---\nweek-start: sat\n---\n").weekStart, "sat");
	assert.equal(weekStartDay(readShared("---\nweek-start: sat\n---\n")), 6);
	assert.equal(readShared("---\nweek-start: SUN\n---\n").weekStart, "sun");
	assert.equal(readShared("---\nweek-start: mon\n---\n").weekStart, "mon");
});

test("setup keys: min-entry, rounding-scope, break-after", () => {
	assert.equal(readShared("---\nmin-entry: 2\n---\n").minEntry, 2);
	const all = readShared("---\nrounding-scope: all\n---\n");
	assert.ok(roundsIn(all, "totals") && roundsIn(all, "review") && roundsIn(all, "export"));
	assert.ok(roundsIn(DEFAULT_SHARED, "totals"));
	assert.ok(!roundsIn(DEFAULT_SHARED, "review"));
	assert.ok(!roundsIn(DEFAULT_SHARED, "export"));
	assert.equal(breakAfterMinutes(readShared("---\nbreak-after: 60\n---\n")), 60);
	assert.equal(breakAfterMinutes(readShared("---\nbreak-after: 120\n---\n")), 120);
	assert.equal(breakAfterMinutes(readShared("---\nbreak-after: off\n---\n")), null);
	assert.equal(breakAfterMinutes(readShared('---\nbreak-after: "off"\n---\n')), null);
});

test("setup keys: logical date with a night owl boundary", () => {
	const s = S({ dayStarts: "4:00" });
	assert.equal(dayStartMinute(s), 240);
	assert.equal(logicalDate(s, "2027-03-14", 90), "2027-03-13");
	assert.equal(logicalDate(s, "2027-03-14", 239), "2027-03-13");
	assert.equal(logicalDate(s, "2027-03-14", 240), "2027-03-14");
	assert.equal(logicalDate(s, "2027-03-14", 1439), "2027-03-14");
	assert.equal(logicalDate(s, "2027-03-01", 60), "2027-02-28", "back across a month");
	// The wall clock, so a DST change never moves the boundary.
	assert.equal(logicalDay(s, new Date(2027, 2, 14, 3, 30)), "2027-03-13");
	assert.equal(logicalDay(s, new Date(2027, 2, 14, 4, 30)), "2027-03-14");
});

test("setup keys: awake hours on a weekday", () => {
	// 2027-01-01 is a Friday.
	const s = S({ awake: "07:00-23:00", awakeDays: { fri: "08:00-01:30" } });
	assert.equal(awakeOn(s, "2027-01-01"), "08:00-01:30");
	assert.equal(awakeOn(s, "2027-01-02"), "07:00-23:00");
	assert.deepEqual(awakeRange(s, "2027-01-01"), [480, 90]);
	assert.ok(!isAwakeAt(s, "2027-01-01", 30), "Thursday's range does not wrap");
	assert.ok(!isAwakeAt(s, "2027-01-01", 479));
	assert.ok(isAwakeAt(s, "2027-01-01", 480));
	assert.ok(isAwakeAt(s, "2027-01-01", 1410));
	assert.ok(isAwakeAt(s, "2027-01-02", 60), "Friday's late hours reach into Saturday");
	assert.ok(!isAwakeAt(s, "2027-01-02", 90));
	assert.ok(!isAwakeAt(s, "2027-01-02", 419));
	assert.ok(isAwakeAt(s, "2027-01-02", 420));
	assert.ok(!isAwakeAt(s, "2027-01-02", 1380));
	assert.ok(!isAwakeAt(s, "2027-01-02", 120));
});

test("setup keys: no weekday overrides is the old rule", () => {
	for (const awake of ["06:30-22:30", "22:00-06:00", "08:00-01:00", "nonsense", "00:00-00:00"]) {
		const s = S({ awake });
		for (let m = 0; m < 1440; m++) {
			// The old rule (TimeActions.isAwake): a <= b ? in [a, b) : >= a or < b; "00:00-00:00" is never awake.
			const [a, b] = awake === "nonsense" ? [0, 1440] : awake.split("-").map((x) => +x.slice(0, 2) * 60 + +x.slice(3));
			const old = a <= b ? m >= a && m < b : m >= a || m < b;
			assert.equal(isAwakeAt(s, "2027-01-01", m), old, `${awake} at ${m}`);
			if (awake !== "00:00-00:00") assert.equal(isAwakeAt(s, "2027-01-01", m), isAwake(awake, m), `nudge rule ${awake} at ${m}`);
		}
	}
});

test("setup keys: days off ranges", () => {
	assert.deepEqual(dayOffSpan("2027-01-02..2027-01-09"), ["2027-01-02", "2027-01-09"]);
	assert.deepEqual(dayOffSpan(" 2026-12-25 "), ["2026-12-25", "2026-12-25"]);
	assert.equal(dayOffSpan("2027-01-09..2027-01-02"), null);
	assert.equal(dayOffSpan("someday"), null);
	const s = S({ daysOff: ["2026-12-25", "2027-01-02..2027-01-04", "junk"] });
	assert.deepEqual([...expandDaysOff(s.daysOff)], ["2026-12-25", "2027-01-02", "2027-01-03", "2027-01-04"]);
	assert.ok(isDayOff(s, "2027-01-03"));
	assert.ok(isDayOff(s, "2027-01-04"));
	assert.ok(isDayOff(s, "2026-12-25"));
	assert.ok(!isDayOff(s, "2027-01-05"));
	assert.ok(!isDayOff(s, "2027-01-01"));
});

test("setup keys: setting a day off splits ranges", () => {
	const r = ["2027-01-02..2027-01-09"];
	assert.deepEqual(setDayOff(r, "2027-01-05", false), ["2027-01-02..2027-01-04", "2027-01-06..2027-01-09"]);
	assert.deepEqual(setDayOff(r, "2027-01-02", false), ["2027-01-03..2027-01-09"]);
	assert.deepEqual(setDayOff(["2027-01-02..2027-01-03"], "2027-01-03", false), ["2027-01-02"]);
	assert.deepEqual(setDayOff(r, "2027-01-03", true), r, "already off inside a range");
	assert.deepEqual(setDayOff(["2026-12-25"], "2026-12-24", true), ["2026-12-24", "2026-12-25"]);
	assert.deepEqual(setDayOff(["2026-12-24", "2026-12-25"], "2026-12-24", false), ["2026-12-25"]);
	assert.deepEqual(setDayOff(["2026-12-25"], "2026-12-25", true), ["2026-12-25"]);
});

test("setup keys: a round trip keeps unknown keys, order and comments", () => {
	const l = new Lines(ALL);
	const s = readShared(ALL);
	const before = keysOf(l);
	for (const f of ["weekStart", "minEntry", "roundingScope", "breakAfter", "daysOff", "askDetails", "learnFrom", "declinedOffers"] as const) assert.equal(setShared(l, f, s[f]), false, f);
	assert.equal(l.toString(), ALL);
	const next: Shared = {
		...s,
		weekStart: "sat",
		breakAfter: 0,
		minEntry: 2,
		awakeDays: { mon: "09:00-17:00", sat: "10:00-02:00" },
		daysOff: ["2027-01-02..2027-01-09"],
		askDetails: "off",
		learnFrom: "2027-02-01",
		declinedOffers: declineOffer(s.declinedOffers, "Alongside:Podcast"),
	};
	for (const f of ["weekStart", "breakAfter", "minEntry", "awakeDays", "daysOff", "askDetails", "learnFrom", "declinedOffers"] as const) setShared(l, f, next[f]);
	const out = l.toString();
	assert.ok(out.includes("storage: month # keep me\n"));
	assert.ok(out.includes("my-own-key: hello   # mine\n"));
	assert.ok(out.includes("week-start: sat\n"));
	assert.ok(out.includes('break-after: "off"\n'));
	assert.ok(out.includes("min-entry: 2\n"));
	assert.ok(out.includes('ask-details: "off"\n'), "off is quoted like any YAML word");
	assert.ok(out.includes("learn-from: 2027-02-01 # fresh start\n"), "the comment stays");
	assert.ok(out.includes("declined-offers: [off-the-clock:body/sleep, goal:math, alongside:podcast]\n"));
	assert.ok(out.includes("days-off: [2027-01-02..2027-01-09]\n"));
	assert.ok(!out.includes("awake-fri"), "an emptied weekday is removed");
	assert.ok(out.includes("awake-mon: 09:00-17:00\n"));
	assert.ok(out.includes("Some words the user wrote.\n"), "the body stays");
	const after = keysOf(l);
	assert.deepEqual(before.filter((k) => k !== "awake-fri"), after.filter((k) => k !== "awake-mon"), "existing keys keep their order");
	assert.equal(after[after.length - 1], "awake-mon");
	const back = readShared(out);
	for (const f of ["weekStart", "breakAfter", "minEntry", "awakeDays", "daysOff", "askDetails", "learnFrom", "declinedOffers"] as const) assert.deepEqual(back[f], next[f], f);
});

test("setup keys: a new file lists the new keys but no weekdays", () => {
	const text = newSharedFile();
	assert.ok(text.includes("week-start: mon\n"));
	assert.ok(text.includes("day-starts: 00:00\n"));
	assert.ok(text.includes("min-entry: 1\n"));
	assert.ok(text.includes("rounding-scope: totals\n"));
	assert.ok(text.includes('break-after: "off"\n'));
	assert.ok(text.includes("ask-details: evening\n"));
	assert.ok(text.includes('learn-from: ""\n'));
	assert.ok(text.includes("declined-offers: []\n"));
	assert.ok(text.includes('offer-shown: ""\n'));
	assert.ok(!text.includes("awake-"));
	assert.deepEqual(readShared(text), DEFAULT_SHARED);
});

test("setup keys: offer-shown is shared", () => {
	assert.equal(readShared("").offerShown, "");
	assert.equal(readShared('---\noffer-shown: ""\n---\n').offerShown, "");
	assert.equal(readShared("---\noffer-shown: soon\n---\n").offerShown, "");
	const s = readShared("---\noffer-shown: 2027-01-05\n---\n");
	assert.equal(s.offerShown, "2027-01-05");
	assert.ok(!mayOffer(s, "2027-01-05"));
	assert.ok(mayOffer(s, "2027-01-06"));
	assert.ok(mayOffer(DEFAULT_SHARED, "2027-01-05"));
	const l = new Lines("---\nstorage: month\noffer-shown: 2027-01-05 # kept\n---\n");
	assert.equal(setShared(l, "offerShown", "2027-01-05"), false, "the same value writes nothing");
	setShared(l, "offerShown", "2027-01-06");
	assert.equal(l.toString(), "---\nstorage: month\noffer-shown: 2027-01-06 # kept\n---\n");
});

test("path columns: Rate and Alongside", () => {
	const l = new Lines(ALL);
	let rows = readRows(l);
	assert.equal(rows[0].rate, 25);
	assert.equal(rows[0].alongside, false);
	assert.equal(rows[1].rate, null);
	assert.equal(rows[1].alongside, true);
	setRow(l, { ...rows[0], rate: 30.5, alongside: true });
	assert.ok(l.toString().includes("| Work | #112233 |  | 30.5 | client A | yes |\n"), "an unknown column's cell stays");
	setRow(l, { ...rows[1], rate: null, alongside: false });
	assert.ok(l.toString().includes("| Music |  |  |  | practice |  |\n"));
	rows = readRows(l);
	assert.equal(rows[0].rate, 30.5);
	assert.equal(rows[0].alongside, true);
	assert.equal(rows[1].rate, null);
});

test("path columns: Counts for", () => {
	const l = new Lines("| Path | Counts for | Notes |\n| --- | --- | --- |\n| Cleaning | Daily tasks, Home/Chores | mine |\n| Music |  | keep |\n");
	let rows = readRows(l);
	assert.deepEqual(rows[0].countsFor, ["Daily tasks", "Home/Chores"]);
	assert.deepEqual(rows[1].countsFor, []);
	setRow(l, { ...rows[1], countsFor: ["Fun"] });
	assert.ok(l.toString().includes("| Music | Fun | keep |\n"), "an unknown column's cell stays");
	rows = readRows(l);
	assert.deepEqual(rows[1].countsFor, ["Fun"]);
	assert.equal(l.lines[2], "| Cleaning | Daily tasks, Home/Chores | mine |", "the other row is untouched");
});

test("path columns: Counts for is added only when needed", () => {
	const l = new Lines(DESIGN_SETTINGS);
	setRow(l, { ...readRows(l).find((r) => r.path === "Phone")!, goal: "≤ 2h day" });
	assert.ok(!l.toString().includes("Counts for"));
	setRow(l, { ...emptyRow("Cleaning"), countsFor: ["Daily tasks"] });
	assert.ok(l.toString().includes("| Path | Colour | Goal | Keywords | Old names | Counts for |\n"));
	assert.ok(l.toString().includes("| ---- | ------ | ---- | -------- | --------- | ---------- |\n"));
	const rows = readRows(l);
	assert.deepEqual(rows.find((r) => r.path === "Cleaning")!.countsFor, ["Daily tasks"]);
	assert.deepEqual(rows.find((r) => r.path === "School")!.countsFor, []);
	assert.equal(rows.find((r) => r.path === "School")!.goal, "≥ 4h day Mon-Fri", "other cells stay");
});

test("fillsBlock: Counts for rules", () => {
	const list: PathRow[] = [
		{ ...emptyRow("Cleaning"), countsFor: ["Daily tasks"] },
		{ ...emptyRow("Home"), countsFor: ["Chores", "Daily tasks/Evening"] },
		emptyRow("Music"),
	];
	const rows = new Map(list.map((r) => [keyOf(r.path), r]));
	assert.ok(fillsBlock("Daily tasks", "daily tasks", rows), "same path");
	assert.ok(fillsBlock("Daily tasks/Dishes", "Daily tasks", rows), "under the block");
	assert.ok(!fillsBlock("Daily tasks", "Daily tasks/Dishes", rows), "a parent does not fill a child block");
	assert.ok(fillsBlock("Cleaning", "Daily tasks", rows), "listed in Counts for");
	assert.ok(fillsBlock("Cleaning/Kitchen", "Daily tasks", rows), "a child of a listed path");
	assert.ok(fillsBlock("Cleaning", "Daily tasks/Morning", rows), "the listed path covers blocks under it");
	assert.ok(!fillsBlock("Home", "Daily tasks", rows), "not a parent of the listed path");
	assert.ok(fillsBlock("Home/Laundry", "Daily tasks/Evening", rows));
	assert.ok(fillsBlock("Home", "Chores", rows));
	assert.ok(!fillsBlock("Music", "Daily tasks", rows));
	assert.ok(!fillsBlock("Gym", "Daily tasks", rows), "no row for the path");
	assert.ok(!fillsBlock("Cleaning", "", rows), "an empty block");
	assert.ok(!fillsBlock("Cleaning", "Daily tasks", new Map()), "with no rows only the path rule");
});

test("path columns: Rate cells", () => {
	assert.equal(rateOf("12,5"), 12.5);
	assert.equal(rateOf("$25"), 25);
	assert.equal(rateOf("0"), 0);
	assert.equal(rateOf(""), null);
	assert.equal(rateOf("-3"), null);
	assert.equal(rateOf("lots"), null);
	assert.equal(rateText(25), "25");
	assert.equal(rateText(12.5), "12.5");
	assert.equal(rateText(null), "");
});

test("path columns: added only when a row needs them", () => {
	const l = new Lines(DESIGN_SETTINGS);
	setRow(l, { ...readRows(l).find((r) => r.path === "Body")!, colour: "#000000" });
	assert.ok(!l.toString().includes("Alongside"));
	assert.ok(!l.toString().includes("Rate"));
	assert.ok(!l.toString().includes("| Ask"));
	setRow(l, { ...readRows(l).find((r) => r.path === "School")!, alongside: true, rate: 12.5 });
	assert.ok(l.toString().includes("| Path | Colour | Goal | Keywords | Old names | Alongside | Rate |\n"));
	const rows = readRows(l);
	assert.equal(rows.find((r) => r.path === "School")!.alongside, true);
	assert.equal(rows.find((r) => r.path === "School")!.rate, 12.5);
	assert.equal(rows.find((r) => r.path === "Body/Sleep")!.goal, "≥ 8h day", "other rows stay as they were");
	assert.equal(rows.find((r) => r.path === "Body/Sleep")!.alongside, false);
	assert.equal(rows.find((r) => r.path === "Body/Sleep")!.rate, null);
	setRow(l, { ...rows.find((r) => r.path === "Phone")!, ask: true });
	assert.ok(l.toString().includes("| Path | Colour | Goal | Keywords | Old names | Alongside | Rate | Ask |\n"));
	const after = readRows(l);
	assert.equal(after.find((r) => r.path === "Phone")!.ask, true);
	assert.equal(after.find((r) => r.path === "School")!.ask, false);
	assert.equal(after.find((r) => r.path === "School")!.alongside, true, "the earlier columns stay");
});

test("path columns: a new column keeps the empty cells before it as |  |", () => {
	const l = new Lines("| Path | Colour | Goal | Keywords | Old names | Counts for |\n| ---- | ------ | ---- | -------- | --------- | ---------- |\n| Cleaning |  |  |  |  | Daily tasks |\n| Music |  |  |  |  |  |\n| Phone |  |  |  |  |  |\n");
	setRow(l, { ...readRows(l).find((r) => r.path === "Phone")!, ask: true });
	const text = l.toString();
	assert.ok(text.includes("| Path | Colour | Goal | Keywords | Old names | Counts for | Ask |\n"), text);
	assert.ok(text.includes("| ---- | ------ | ---- | -------- | --------- | ---------- | --- |\n"), text);
	assert.ok(text.includes("| Music |  |  |  |  |  |  |\n"), "an empty Counts for cell stays |  |: " + text);
	assert.ok(text.includes("| Cleaning |  |  |  |  | Daily tasks |  |\n"), text);
	assert.ok(text.includes("| Phone |  |  |  |  |  | yes |\n"), text);
	assert.ok(!/\| \|/.test(text), "no cell written as | |: " + text);
	// A row with no closing pipe still gets one cell more.
	const open = new Lines("| Path | Counts for |\n| --- | --- |\n| Music |\n| Phone |  |\n");
	setRow(open, { ...readRows(open).find((r) => r.path === "Phone")!, ask: true });
	assert.ok(open.toString().includes("| Music |  |\n"), open.toString());
	assert.equal(readRows(open).find((r) => r.path === "Phone")!.ask, true);
});

// ------------------------------------------------------------ The store

const TEMPLATE = "---\ntags:\n  - daily\n---\n# Time\n```hours\n```\n";
const NOTE = "---\ntags: [daily]\n---\n# Time\n%% hours desk %%\n" +
	"- 00:00 – 07:00 **Body/Sleep** ^a\n- 08:00 – 09:00 **School** ^b\n- 09:00 – 09:30 **Phone** rest #off ^c\n%% /hours desk %%\n";
const HEAD_OFF = "| Path | Colour | Goal | Keywords | Old names | Off the clock |\n| ---- | ------ | ---- | -------- | --------- | --- |\n";

function vault(shared: string, note?: string) {
	return new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, "Templates/Daily Note Template.md": TEMPLATE, [SHARED_PATH]: shared, ...(note ? { "Daily/2026-12-19.md": note } : {}) });
}

test("totals leave off-the-clock time out", async () => {
	const v = vault(DESK_WRITES, NOTE);
	const s = makeStore(v, new Clock("2026-12-20 12:00"));
	await s.loadShared();
	await s.updateTotals(["2026-12-19"]);
	const fm = readFrontmatter(v.get("Daily/2026-12-19.md")!);
	assert.equal(fm["time-total"], "60");
	assert.equal(fm["time-untracked"], "60", "the hour between sleep and school is still untracked");
	assert.equal(fm["time-school"], "60");
	assert.equal(fm["time-body"], undefined, "Body holds only Sleep, which is off");
	assert.equal(fm["time-phone"], undefined, "the #off entry leaves Phone out");
});

test("totals count Sleep switched to count", async () => {
	const v = vault(DESK_WRITES + HEAD_OFF + "| Body/Sleep | | | | | no |\n", NOTE);
	const s = makeStore(v, new Clock("2026-12-20 12:00"));
	await s.loadShared();
	await s.updateTotals(["2026-12-19"]);
	const fm = readFrontmatter(v.get("Daily/2026-12-19.md")!);
	assert.equal(fm["time-total"], "480");
	assert.equal(fm["time-body"], "420");
});

test("totals round only when the scope covers them", async () => {
	const note = "---\ntags: [daily]\n---\n# Time\n%% hours desk %%\n- 08:00 – 08:50 **School** ^b\n%% /hours desk %%\n";
	const total = async (scope: string) => {
		const v = vault(`---\ntotals-writer: desk\nrounding: 15\nrounding-scope: ${scope}\n---\n`, note);
		const s = makeStore(v, new Clock("2026-12-20 12:00"));
		await s.loadShared();
		await s.updateTotals(["2026-12-19"]);
		return readFrontmatter(v.get("Daily/2026-12-19.md")!)["time-total"];
	};
	assert.equal(await total("totals"), "45");
	assert.equal(await total("all"), "45");
	assert.equal(await total("review"), "50", "exact when rounding is for reviews");
	assert.equal(await total("export"), "50");
});

test("stop drops runs shorter than min-entry", async () => {
	const v = vault("---\ntotals-writer: desk\nmin-entry: 5\n---\n");
	const c = new Clock("2026-12-19 09:00");
	const s = makeStore(v, c);
	await s.loadShared();
	await s.start("School");
	c.set("2026-12-19 09:04");
	assert.equal(await s.stop(), null, "4 minutes is under min-entry");
	assert.equal((await s.day("2026-12-19")).entries.length, 0);
	await s.start("School");
	c.set("2026-12-19 09:09");
	assert.equal((await s.stop())!.min, 5);
	// A switch drops the short run too, and the new one starts.
	c.set("2026-12-19 10:00");
	await s.start("Read");
	c.set("2026-12-19 10:02");
	const next = await s.start("Phone");
	assert.equal(next.ended, null);
	assert.deepEqual((await s.day("2026-12-19")).entries.map((e) => e.path), ["School", "Phone"]);
});
