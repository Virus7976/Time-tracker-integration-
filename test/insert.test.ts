import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDoc } from "../src/core/doc";
import { buildDays } from "../src/core/day";
import { blockFilter, parseOptions } from "../src/core/blockOptions";
import { blockSource, dayLines, findEntries, fitScore, insertChoices, keepFor, placeBlock, placeInline, spanOf, summaryTitle, withDays } from "../src/core/insert";

const day = (date: string, body: string) => buildDays([date], { entries: parseDoc(`%% hours desk %%\n${body}\n%% /hours desk %%\n`, date).entries, now: { date: "2026-12-23", minute: 23 * 60 } })[0];
const ctx = { today: "2026-12-23", anchor: "2026-12-23", weekStart: 1, paths: ["School/Math", "Reading", "Body Care"], tags: ["focus", "essay"] };

test("an empty box lists the dates first, then paths and tags; no search row", () => {
	const c = insertChoices("", ctx);
	assert.deepEqual(c.slice(0, 6).map((p) => p.label), ["Today", "Yesterday", "This week", "Last week", "This month", "Last month"]);
	assert.equal(c.find((p) => p.label === "This week")!.date, "2026-12-21");
	assert.equal(c.find((p) => p.label === "Last month")!.date, "2026-11-01");
	assert.ok(c.some((p) => p.kind === "path" && p.path === "Reading"));
	assert.ok(c.some((p) => p.kind === "tag" && p.label === "#focus"));
	assert.ok(!c.some((p) => p.kind === "search"));
});

test("in a daily note the rows are about that note's day", () => {
	const c = insertChoices("", { ...ctx, anchor: "2026-11-04" });
	assert.equal(c[0].label, "This note's day");
	assert.equal(c[0].date, "2026-11-04");
	assert.equal(c.find((p) => p.label === "That week")!.date, "2026-11-02");
	assert.equal(c.find((p) => p.label === "That month")!.date, "2026-11-01");
});

test("typing ranks the best fit first and always offers a search; nothing else fitting puts the search on top", () => {
	const math = insertChoices("math", ctx);
	assert.equal(math[0].label, "School/Math");
	assert.equal(math[math.length - 1].kind, "search");
	assert.equal(insertChoices("wk", ctx)[0].label, "This week");
	const none = insertChoices("what did I do on the essay", ctx);
	assert.equal(none[0].kind, "search");
	assert.equal(none[0].query, "what did I do on the essay");
	assert.equal(insertChoices("2026-12-01", ctx)[0].date, "2026-12-01");
	assert.equal(insertChoices("2026-10", ctx)[0].kind, "month");
	assert.equal(fitScore("sch", "School/Math"), 3);
	assert.equal(fitScore("ma", "School/Math"), 2);
	assert.equal(fitScore("slm", "School/Math"), 1);
	assert.equal(fitScore("zz", "School/Math"), 0);
});

test("live blocks keep days, weeks and months to their dates; paths, tags and searches look back from today", () => {
	assert.equal(blockSource({ kind: "day", label: "", aux: "", date: "2026-12-19" }), "```hours\ndate: 2026-12-19\n```\n");
	assert.equal(blockSource({ kind: "week", label: "", aux: "", date: "2026-12-21" }), "```hours\nrange: week\ndate: 2026-12-21\n```\n");
	assert.equal(blockSource({ kind: "path", label: "", aux: "", path: "Body Care" }), "```hours\ndays: 30\ndate: today\npath: Body Care\nshow: totals, list\n```\n");
	const s = blockSource({ kind: "search", label: "", aux: "", query: "essay #draft" });
	assert.equal(s, "```hours\ndays: 366\ndate: today\nsearch: essay #draft\nshow: totals, list\n```\n");
	// What it writes the block reads back without errors.
	const o = parseOptions(s.replace(/^```hours\n|```\n$/g, ""));
	assert.deepEqual(o.errors, []);
	assert.equal(o.search, "essay #draft");
	assert.equal(o.days, 366);
});

test("the block's search filter keeps only what the search finds and counts it again", () => {
	const d = day("2026-12-22", "- 08:00 – 09:00 **School/Essay** first draft #draft ^a\n- 09:00 – 09:30 **Reading** ^b\n- 10:00 – 10:20 **School/Math** essay question ^c");
	const f = blockFilter(d, { path: "", tag: "", search: "essay #draft" }, "2026-12-23");
	assert.deepEqual(f.entries.map((e) => e.id), ["a"]);
	assert.equal(f.total, 60);
	assert.equal(blockFilter(d, { path: "", tag: "", search: "" }), d);
});

test("summary titles, spans and filters for each kind", () => {
	const t = "2026-12-23";
	assert.equal(summaryTitle({ kind: "day", label: "", aux: "", date: t }, t, 1), "Tracked today");
	assert.equal(summaryTitle({ kind: "month", label: "", aux: "", date: "2026-11-01" }, t, 1), "Tracked in 2026-11");
	assert.equal(summaryTitle({ kind: "tag", label: "", aux: "", tag: "focus" }, t, 1), "Tracked with #focus, last 30 days");
	assert.equal(summaryTitle({ kind: "search", label: "", aux: "", query: "essay" }, t, 1), 'Tracked for "essay"');
	assert.deepEqual(spanOf({ kind: "path", label: "", aux: "", path: "x" }, t, 1), ["2026-11-24", t]);
	assert.equal(spanOf({ kind: "search", label: "", aux: "", query: "x" }, t, 1), null);
	assert.equal(keepFor({ kind: "week", label: "", aux: "", date: t }, t), null);
	const d = day("2026-12-22", "- 08:00 – 09:00 **School/Math** #Focus ^a\n- 09:00 – 09:30 **Schoolwork** #focused ^b");
	const path = keepFor({ kind: "path", label: "", aux: "", path: "School" }, t)!;
	assert.deepEqual(d.entries.filter(path).map((e) => e.id), ["a"]);
	const tag = keepFor({ kind: "tag", label: "", aux: "", tag: "focus" }, t)!;
	assert.deepEqual(d.entries.filter(tag).map((e) => e.id), ["a"]);
});

test("the days list is newest first, linked, and counts what it leaves out", () => {
	const days = ["2026-12-01", "2026-12-05", "2026-12-03"].map((d) => day(d, "- 08:00 – 08:30 **Read** ^a"));
	assert.equal(dayLines(days, (d) => `[[${d}]]`), "Days:\n- [[2026-12-05]] 30m\n- [[2026-12-03]] 30m\n- [[2026-12-01]] 30m\n");
	assert.equal(dayLines(days, (d) => `[[${d}]]`, 2), "Days:\n- [[2026-12-05]] 30m\n- [[2026-12-03]] 30m\n- 1 more days\n");
	assert.equal(dayLines([], (d) => d), "");
});

test("find when: the search Review uses, newest first, an empty search lists the newest entries", () => {
	const days = [
		day("2026-12-01", "- 08:00 – 09:00 **School/Essay** outline #draft ^a"),
		day("2026-12-20", "- 08:00 – 09:00 **School/Essay** second draft #draft ^b\n- 13:00 – 13:30 **Reading** essays on habit ^c"),
		day("2026-12-10", "- 08:00 – 09:00 **Body** ^d"),
	];
	const t = "2026-12-23";
	assert.deepEqual(findEntries(days, "essay", t).map((f) => f.entry.id), ["c", "b", "a"]);
	assert.deepEqual(findEntries(days, "#draft", t).map((f) => f.date), ["2026-12-20", "2026-12-01"]);
	// One slip in a long word still finds it; the date keeps out the older one.
	assert.deepEqual(findEntries(days, "essey after:2026-12-15", t).map((f) => f.entry.id), ["b"]);
	assert.deepEqual(findEntries(days, "", t).map((f) => f.entry.id), ["c", "b", "d", "a"]);
	assert.deepEqual(findEntries(days, "", t, 2).map((f) => f.entry.id), ["c", "b"]);
	assert.deepEqual(findEntries(days, "path:Body", t).map((f) => f.entry.id), ["d"]);
});

test("a summary or block goes on lines of its own, with blank lines where words touch it", () => {
	assert.equal(placeBlock("**Tracked today:** 3h\n", "", "", ""), "**Tracked today:** 3h\n");
	assert.equal(placeBlock("**Tracked today:** 3h\n", "I worked", "", ""), "\n\n**Tracked today:** 3h\n");
	assert.equal(placeBlock("**Tracked today:** 3h\n", "", "", "A paragraph."), "\n**Tracked today:** 3h\n");
	assert.equal(placeBlock("```hours\n```\n", "", "and more", ""), "```hours\n```\n\n");
});

test("the days list is its own paragraph, not part of the summary's last item", () => {
	assert.equal(withDays("**T:** 3h\n- S 3h\n", "Days:\n- [[d]] 3h\n"), "**T:** 3h\n- S 3h\n\nDays:\n- [[d]] 3h\n");
	assert.equal(withDays("**T:** nothing.\n", ""), "**T:** nothing.\n");
});

test("a day link in a sentence gets spaces where words touch it", () => {
	assert.equal(placeInline("[[d]]", "on", "I"), " [[d]] ");
	assert.equal(placeInline("[[d]]", "on ", "."), "[[d]]");
});
