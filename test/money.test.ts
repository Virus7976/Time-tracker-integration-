// A port of ObsiTime's MoneyTest: rounding where you choose, and money from the Rate column.
import { test } from "node:test";
import assert from "node:assert/strict";
import { amount, byPath, formatMoney, moneyAny, plainMoney, rateFor, rateWords, roundedDuration, roundStep, under } from "../src/core/money";
import { DEFAULT_SHARED, emptyRow, type Shared } from "../src/core/shared";
import { keyOf, type PathRow } from "../src/core/paths";
import { summaryMarkdown } from "../src/core/summary";
import { days, e, hm } from "./fixtures";

const S = (o: Partial<Shared>): Shared => ({ ...DEFAULT_SHARED, ...o });
const rows = (...r: PathRow[]) => new Map(r.map((x) => [keyOf(x.path), x]));

test("money: rounding steps by scope", () => {
	const s = S({ rounding: 15, roundingScope: "export" });
	assert.equal(roundStep(s, "export"), 15);
	assert.equal(roundStep(s, "review"), 1);
	const all = S({ rounding: 15, roundingScope: "all" });
	assert.equal(roundStep(all, "review"), 15);
	assert.equal(roundStep(all, "totals"), 15);
	assert.equal(roundStep({ ...all, rounding: 1 }, "export"), 1);
	assert.equal(roundedDuration(hm(8, 23), 15), "8h 30m");
	assert.equal(roundedDuration(hm(8, 23), 1), "8h 23m");
});

const r = rows({ ...emptyRow("Work"), rate: 50 }, { ...emptyRow("Work/Acme"), rate: 80 }, emptyRow("School"));

test("money: a rate passes down to the paths under it", () => {
	assert.equal(rateFor("Work/Acme/Design", r)!.rate, 80);
	assert.equal(rateFor("Work/Beta", r)!.rate, 50);
	assert.equal(rateFor("work/beta", r)!.path, "Work");
	assert.equal(rateFor("School", r), null);
	assert.ok(moneyAny(r.values()));
	assert.ok(!moneyAny(rows(emptyRow("School")).values()));
});

test("money: amounts round each path first, then cents", () => {
	const r = rows({ ...emptyRow("Work"), rate: 40 });
	// 8h 23m at 40 an hour: exact 335.33; rounded to 15 min it is 8h 30m, 340.
	assert.equal(amount(new Map([["Work/Acme", hm(8, 23)]]), r), 335.33);
	assert.equal(amount(new Map([["Work/Acme", hm(8, 23)]]), r, 15), 340);
	assert.equal(amount(new Map([["Work/Acme", hm(8, 23)], ["School", 600]]), r, 15), 340);
	assert.deepEqual([...under(new Map([["Work/Acme", 5], ["School", 3]]), "work")], [["Work/Acme", 5]]);
});

test("money: words and plain numbers", () => {
	assert.equal(formatMoney(340, "en-US"), "340");
	assert.equal(formatMoney(12.5, "en-US"), "12.50");
	assert.equal(formatMoney(1204, "en-US"), "1,204");
	assert.equal(plainMoney(340), "340.00");
	assert.ok(rateWords(50).endsWith("50 an hour"));
});

test("money: byPath leaves off-the-clock time out; the summary shows money only with a rate", () => {
	const d = "2027-01-04";
	const ds = days([d], [e(d, "a", hm(9), hm(10), "Work/Acme"), e(d, "b", hm(10), hm(11), "Sleep"), e(d, "c", hm(11), hm(12), "School")]);
	assert.deepEqual([...byPath(ds, r)], [["Work/Acme", 60], ["School", 60]]);
	assert.match(summaryMarkdown(ds, { title: "Today", ratings: false, rows: r }), /80 earned/);
	assert.doesNotMatch(summaryMarkdown(ds, { title: "Today", ratings: false, rows: rows(emptyRow("School")) }), /earned/);
	assert.match(summaryMarkdown(days([d], [e(d, "a", hm(9), hm(9, 50), "School")]), { title: "Today", ratings: false, step: 15 }), /\*\*Today:\*\* 45m/);
});
