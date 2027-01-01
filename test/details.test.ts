// A port of ObsiTime's DetailsTest: when to ask for a note and tags, and what Review shows of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { askAtStop, detailsKey, detailsModeOf, keepRecent, mergeReply, missingDetails, pathTagTotals, recentNotes, tagsForPath, usualTag } from "../src/core/details";
import { readShared } from "../src/core/shared";
import { day, days, e, hm } from "./fixtures";

test("details: the mode reads from ask-details, evening by default", () => {
	assert.equal(detailsModeOf(readShared("---\nask-details: stop\n---\n").askDetails), "stop");
	assert.equal(detailsModeOf(readShared("---\nask-details: banana\n---\n").askDetails), "evening");
	assert.equal(detailsModeOf(null), "evening");
	assert.equal(detailsModeOf("never"), "off");
});

test("details: asked at a stop only when the path asks or the mode is stop", () => {
	assert.ok(askAtStop("stop", false, false, "", 30));
	assert.ok(!askAtStop("evening", false, false, "", 30));
	assert.ok(!askAtStop("off", false, false, "", 30));
	assert.ok(askAtStop("off", true, false, "", 30), "a path marked Ask always asks");
	assert.ok(askAtStop("evening", true, false, "", 30));
	assert.ok(!askAtStop("stop", true, false, "ch 3 #algebra", 30));
	assert.ok(!askAtStop("stop", true, true, "", 480));
	assert.ok(!askAtStop("stop", true, false, "", 1));
});

test("details: the review lists untagged entries longest first, at most five", () => {
	const d = "2026-12-31";
	const x = day(d, [
		e(d, "a", hm(8), hm(9), "School/Math"),
		e(d, "b", hm(9), hm(9, 3), "School/Math"),
		e(d, "c", hm(10), hm(12), "Reading"),
		e(d, "d", hm(12), hm(13), "Gym", null, "legs"),
		e(d, "e", hm(13), hm(13, 30), "Chores"),
		e(d, "f", hm(14), hm(14, 20), "Email"),
		e(d, "g", hm(15), hm(15, 10), "Walk"),
		e(d, "h", hm(16), hm(16, 15), "Tidy"),
		e(d, "i", hm(17), hm(17, 45), "Sleep"),
		e(d, "j", hm(18), null, "Cook"),
	], { date: d, minute: hm(19) });
	assert.deepEqual(missingDetails(x, (p) => p === "Sleep").map((y) => y.id), ["c", "a", "e", "f", "h"]);
	assert.deepEqual(missingDetails(x, (p) => p === "Sleep", new Set([detailsKey(d, "a")])).map((y) => y.id), ["c", "e", "f", "h", "g"]);
	assert.deepEqual(missingDetails(null), []);
	assert.deepEqual(keepRecent(["2026-12-31|a", "2026-12-30|b", "2026-12-01|c", "2026-12-31|a"], "2026-12-31", "2026-12-30"), ["2026-12-31|a", "2026-12-30|b"]);
});

test("details: a usual tag needs a habit; a path's own tags come first", () => {
	const d1 = "2026-12-29", d2 = "2026-12-30", d3 = "2026-12-31";
	const tagged = days([d1, d2, d3], [
		e(d1, "a", hm(8), hm(9), "School/Math", null, "#algebra"),
		e(d2, "b", hm(8), hm(9), "School/Math", null, "worksheet #algebra"),
		e(d3, "c", hm(8), hm(9), "School/Math", null, "#geometry"),
		e(d3, "d", hm(10), hm(11), "School/Math"),
		e(d3, "e", hm(12), hm(13), "Gym"),
		e(d2, "f", hm(12), hm(13), "Gym"),
		e(d1, "g", hm(12), hm(13), "Gym", null, "#legs"),
	]);
	assert.equal(usualTag(tagged, "school/math"), "algebra");
	assert.equal(usualTag(tagged, "Gym"), null);
	assert.equal(usualTag(tagged, "Nothing"), null);
	assert.deepEqual(tagsForPath(tagged, "School/Math"), ["algebra", "geometry"]);
});

test("details: tag totals count the path and its children; recent notes are words, newest first", () => {
	const d = "2026-12-31";
	const got = pathTagTotals([day(d, [
		e(d, "a", hm(8), hm(9, 40), "School/Math", null, "#algebra"),
		e(d, "b", hm(10), hm(11), "School/Math/Exam", null, "#algebra #test"),
		e(d, "c", hm(12), hm(13), "Schoolwork", null, "#algebra"),
	])], "School");
	assert.deepEqual(got, [["algebra", 160], ["test", 60]]);
	const notes = recentNotes([day(d, [
		e(d, "a", hm(8), hm(9), "Reading", null, "Dune #book"),
		e(d, "b", hm(10), hm(11), "Reading", null, "Hyperion"),
		e(d, "c", hm(12), hm(13), "Reading", null, "#book"),
		e(d, "d", hm(14), hm(15), "Reading", null, "dune"),
	])], "reading");
	assert.deepEqual(notes, ["dune", "Hyperion"]);
});

test("details: a reply merges into the note", () => {
	assert.equal(mergeReply("", "ch 3 #algebra"), "ch 3 #algebra");
	assert.equal(mergeReply("#algebra", "ch 3 #Algebra"), "#algebra ch 3");
	assert.equal(mergeReply("worksheet", "#algebra"), "worksheet #algebra");
	assert.equal(mergeReply("worksheet", "  \n "), "worksheet");
	assert.equal(mergeReply("a", "b\n#x #y"), "a b #x #y");
});
