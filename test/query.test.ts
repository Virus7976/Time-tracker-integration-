import { test } from "node:test";
import assert from "node:assert/strict";
import { isEmptySearch, matchesSearch, parseSearch, pathQuery, splitAgo, splitRange } from "../src/core/query";

test("splitAgo reads a trailing -15", () => {
	assert.deepEqual(splitAgo("math -15"), ["math", 15]);
	assert.deepEqual(splitAgo("math -15m"), ["math", 15]);
	assert.deepEqual(splitAgo("math"), ["math", 0]);
	assert.deepEqual(splitAgo("13:00-14:10"), ["13:00-14:10", 0], "a range is not an ago");
});

test("splitRange reads a block after or before the path", () => {
	assert.deepEqual(splitRange("math 13:00-14:10"), { path: "math", start: 780, end: 850 });
	assert.deepEqual(splitRange("13:00-14:10 math"), { path: "math", start: 780, end: 850 });
	assert.deepEqual(splitRange("School/Body Care 9:05 – 9:40"), { path: "School/Body Care", start: 545, end: 580 });
	assert.deepEqual(splitRange("9:05-9:40"), { path: "", start: 545, end: 580 });
	assert.deepEqual(splitRange("sleep 23:30-0:15"), { path: "sleep", start: 1410, end: 1440 + 15 }, "past midnight ends the next day");
});

test("splitRange leaves plain paths and bad times alone", () => {
	assert.equal(splitRange("math"), null);
	assert.equal(splitRange("math -15"), null);
	assert.equal(splitRange("math 25:00-26:00"), null);
	assert.equal(splitRange("math 13-14"), null, "h:mm is needed, so a path with numbers is safe");
	assert.equal(splitRange("Room 101"), null);
});

test("a #tag search matches whole tags only", () => {
	const s = parseSearch("#math");
	const e = { shown: "School", path: "School", note: "" };
	assert.ok(matchesSearch(e, s, ["math"]));
	assert.ok(matchesSearch(e, s, ["Math/algebra"]), "a tag under it counts");
	assert.ok(!matchesSearch(e, s, ["mathematics"]));
	assert.ok(!matchesSearch(e, s, []));
});

test("a path: search takes the path and what is under it", () => {
	const s = parseSearch("path:School/Math");
	assert.equal(s.path, "School/Math");
	assert.ok(matchesSearch({ shown: "School/Math", path: "school/math", note: "" }, s, []));
	assert.ok(matchesSearch({ shown: "School/Math/HW", path: "x", note: "" }, s, []));
	assert.ok(!matchesSearch({ shown: "School/Mathematics", path: "x", note: "" }, s, []));
	const q = parseSearch(`${pathQuery("Body Care")} teeth`);
	assert.equal(q.path, "Body Care");
	assert.deepEqual(q.words, ["teeth"]);
	assert.ok(matchesSearch({ shown: "Body Care", path: "Body Care", note: "brushed teeth" }, q, []));
	assert.ok(!matchesSearch({ shown: "Body Care", path: "Body Care", note: "shower" }, q, []));
});

test("words match path or note; empty searches are empty", () => {
	const s = parseSearch("Read  novel");
	assert.deepEqual(s.words, ["read", "novel"]);
	assert.ok(matchesSearch({ shown: "Read", path: "Read", note: "a novel" }, s, []));
	assert.ok(isEmptySearch(parseSearch("  ")));
	assert.ok(isEmptySearch(parseSearch("#")));
});
