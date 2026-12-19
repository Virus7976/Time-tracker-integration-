import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLine, formatLine, newId, derivedId, minutes, cleanNote, looksLikeEntry } from "../src/core/line";
import { rng } from "./helpers";

test("a full line: times, path, rating, note with tags and links, id", () => {
	const e = parseLine("- 07:05 – 09:03 **School/Math/Homework** ★5 Finished the 1.8 worksheet #focus [[time-design]] ^t7k2m3")!;
	assert.equal(e.start, 7 * 60 + 5);
	assert.equal(e.end, 9 * 60 + 3);
	assert.equal(e.path, "School/Math/Homework");
	assert.equal(e.rating, 5);
	assert.equal(e.note, "Finished the 1.8 worksheet #focus [[time-design]]");
	assert.equal(e.id, "t7k2m3");
	assert.equal(e.hasId, true);
});

test("a running line has no end", () => {
	const e = parseLine("- 14:10 – **School/Physics** ^t7k2m9")!;
	assert.equal(e.end, null);
	assert.equal(e.path, "School/Physics");
	assert.equal(e.rating, null);
	assert.equal(e.note, "");
});

test("+1 ends on the next day; an end before the start with no +1 is read as the next day", () => {
	assert.equal(parseLine("- 23:12 – 06:48+1 **Body/Sleep** ^t7k2m1")!.end, 1440 + 6 * 60 + 48);
	assert.equal(parseLine("- 23:12 – 06:48 **Body/Sleep** ^a")!.end, 1440 + 6 * 60 + 48);
	assert.equal(parseLine("- 22:00 – 01:00+2 **Trip** ^a")!.end, 2 * 1440 + 60);
});

test("forgiving reading: hyphen, em dash, short hours, other bullets, indent, CRLF, no id", () => {
	for (const l of ["- 7:05 - 9:03 **Read** ^x1", "* 07:05 — 09:03 **Read** ^x1", "  + 07:05 –09:03 **Read** ^x1", "- 07:05 – 09:03 **Read** ^x1\r"]) {
		const e = parseLine(l)!;
		assert.ok(e, l);
		assert.equal(e.start, 425, l);
		assert.equal(e.end, 543, l);
		assert.equal(e.id, "x1", l);
	}
	const noId = parseLine("- 07:05 – 09:03 **Read** a good book")!;
	assert.equal(noId.id, "");
	assert.equal(noId.hasId, false);
	assert.equal(noId.note, "a good book");
});

test("not entries: plain text, bad times, no path, a heading", () => {
	for (const l of ["Just some text", "- 25:00 – 26:00 **X** ^a", "- 07:05 – 09:03 no path ^a", "## 2026-12-19", "", "- 07:65 – **X** ^a"]) assert.equal(parseLine(l), null, l);
	assert.equal(looksLikeEntry("- 07:05 – 09:03 no path ^a"), true);
	assert.equal(looksLikeEntry("Just text"), false);
});

test("a star in the note is not a rating; a rating must follow the path", () => {
	const e = parseLine("- 08:00 – 09:00 **Music** played ★5 songs ^a")!;
	assert.equal(e.rating, null);
	assert.equal(e.note, "played ★5 songs");
	const f = parseLine("- 08:00 – 09:00 **Music** ★3 ^a")!;
	assert.equal(f.rating, 3);
	assert.equal(f.note, "");
});

test("writing gives the one exact form, and reads back the same", () => {
	const cases = [
		"- 07:05 – 09:03 **School/Math/Homework** ★5 Finished the 1.8 worksheet #focus ^t7k2m3",
		"- 14:10 – **School/Physics** ^t7k2m9",
		"- 23:12 – 06:48+1 **Body/Sleep** ^t7k2m1",
		"- 06:48 – 07:05 **Body/Eating** ★3 ^t7k2m2",
		"- 09:03 – 09:25 **Phone** ★1 Scrolled, not worth it ^t7k2m4",
	];
	for (const c of cases) assert.equal(formatLine(parseLine(c)!), c);
	assert.equal(formatLine(parseLine("* 7:05 - 9:03 **Read** ^x1")!), "- 07:05 – 09:03 **Read** ^x1");
});

test("notes are kept to one line and cannot fake an id", () => {
	assert.equal(cleanNote("one\ntwo\r\nthree"), "one two three");
	assert.equal(cleanNote("text ^abc"), "text");
	const line = formatLine({ id: "t1", start: 60, end: 120, path: "A", rating: null, note: "x\ny ^zz", hasId: true });
	assert.equal(line, "- 01:00 – 02:00 **A** x y ^t1");
	assert.equal(parseLine(line)!.id, "t1");
});

test("paths are tidied on read and write", () => {
	assert.equal(parseLine("- 01:00 – 02:00 ** School / Math ** ^a")!.path, "School/Math");
	assert.equal(formatLine({ id: "a", start: 0, end: 5, path: "/A//B/", rating: null, note: "", hasId: true }), "- 00:00 – 00:05 **A/B** ^a");
});

test("ids: t + 6 base-36 characters; derived ids are stable", () => {
	const r = rng(3);
	for (let i = 0; i < 50; i++) assert.match(newId(r), /^t[0-9a-z]{6}$/);
	assert.equal(derivedId(425, "Read"), derivedId(425, "read"));
	assert.notEqual(derivedId(425, "Read"), derivedId(426, "Read"));
	assert.match(derivedId(1, "x"), /^t[0-9a-z]{6}$/);
});

test("minutes: closed, running up to now, never below zero", () => {
	assert.equal(minutes(parseLine("- 07:05 – 09:03 **A** ^a")!), 118);
	assert.equal(minutes(parseLine("- 07:05 – **A** ^a")!, 8 * 60), 55);
	assert.equal(minutes(parseLine("- 07:05 – **A** ^a")!, 7 * 60), 0);
});
