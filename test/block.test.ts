import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDoc } from "../src/core/doc";
import { buildDays } from "../src/core/day";
import { blockFilter, parseOptions } from "../src/core/blockOptions";

test("block options: defaults, new ones, and errors that say what is allowed", () => {
	const d = parseOptions("");
	assert.deepEqual(d.show, ["bar", "totals", "worth", "list"]);
	const o = parseOptions("days: 7\nshow: tags, goals\ntag: #Deep Work\npath: School/\n");
	assert.equal(o.days, 7);
	assert.deepEqual(o.show, ["tags", "goals"]);
	assert.equal(o.tag, "Deep-Work");
	assert.equal(o.path, "School");
	assert.deepEqual(o.errors, []);
	assert.deepEqual(parseOptions("days: 0\nshow: pie\nwho: me").errors, ["days is a number from 1 to 366", "show takes bar, totals, worth, list, tags, goals, year", "Unknown option: who"]);
});

test("path and tag filters keep only matching entries and count them again", () => {
	const text = "%% hours desk %%\n- 08:00 – 09:00 **School/Math** ★5 #focus ^a\n- 09:00 – 09:30 **School/Art** ^b\n- 10:00 – 11:00 **Gym** #focus ^c\n%% /hours desk %%\n";
	const [day] = buildDays(["2026-12-21"], { entries: parseDoc(text, "2026-12-21").entries, now: { date: "2026-12-21", minute: 12 * 60 } });
	const f = blockFilter(day, { path: "", tag: "focus" });
	assert.equal(f.total, 120);
	assert.equal(f.good, 60);
	assert.equal(f.rolled.get("gym"), 60);
	assert.equal(f.rolled.get("school/art"), undefined);
	const both = blockFilter(day, { path: "School", tag: "focus" });
	assert.deepEqual(both.entries.map((e) => e.id), ["a"]);
	assert.equal(blockFilter(day, { path: "", tag: "" }), day);
});
