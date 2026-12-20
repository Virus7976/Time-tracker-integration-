import { test } from "node:test";
import assert from "node:assert/strict";
import { addTag, hasTag, joinNote, normTag, removeTag, tagsOf, withoutTags } from "../src/core/tags";
import { formatLine, parseLine } from "../src/core/line";

test("tagsOf reads Obsidian tags: nested, unicode, once each, not numbers or links", () => {
	assert.deepEqual(tagsOf("Read ch 3 #book #school/math #Book #café #2024 [[Note#Heading]] x#no"), ["book", "school/math", "café"]);
	assert.deepEqual(tagsOf(""), []);
	assert.deepEqual(tagsOf("#focus"), ["focus"]);
});

test("normTag makes a typed tag valid", () => {
	assert.equal(normTag("#deep work"), "deep-work");
	assert.equal(normTag("  ##School/Math/ "), "School/Math");
	assert.equal(normTag("a,b!c"), "abc");
	assert.equal(normTag("123"), "");
	assert.equal(normTag("#"), "");
	assert.equal(normTag("y2k"), "y2k");
});

test("addTag appends once and keeps the note's words", () => {
	assert.equal(addTag("", "focus"), "#focus");
	assert.equal(addTag("Worksheet 1.8", "#focus"), "Worksheet 1.8 #focus");
	assert.equal(addTag("Worksheet #Focus", "focus"), "Worksheet #Focus");
	assert.equal(addTag("Worksheet", "!!"), "Worksheet");
	assert.equal(addTag("Worksheet", "deep work"), "Worksheet #deep-work");
	assert.ok(hasTag(addTag("x", "a/b"), "A/B"));
});

test("removeTag takes out every use, not sub-tags or longer tags", () => {
	assert.equal(removeTag("Read #book chapter 3 #book", "book"), "Read chapter 3");
	assert.equal(removeTag("#book/fiction #books #book", "#book"), "#book/fiction #books");
	assert.equal(removeTag("#FOCUS start", "focus"), "start");
	assert.equal(removeTag("no tags here", "focus"), "no tags here");
	assert.equal(removeTag("[[Note#focus]] #focus", "focus"), "[[Note#focus]]");
});

test("withoutTags and joinNote split and join words and tags", () => {
	const note = "Read #book chapter 3 [[Ch3]] #focus";
	assert.equal(withoutTags(note), "Read chapter 3 [[Ch3]]");
	assert.equal(joinNote(withoutTags(note), tagsOf(note)), "Read chapter 3 [[Ch3]] #book #focus");
	assert.equal(joinNote("new #focus", ["focus", "book"]), "new #focus #book");
	assert.equal(joinNote("", ["a"]), "#a");
	assert.equal(joinNote("two\nlines", []), "two lines");
});

test("a tag added to a line survives writing and reading it back", () => {
	const e = parseLine("- 07:05 – 09:03 **School/Math** ★5 Worksheet ^t7k2m3")!;
	const tagged = { ...e, note: addTag(e.note, "focus") };
	const line = formatLine(tagged);
	assert.equal(line, "- 07:05 – 09:03 **School/Math** ★5 Worksheet #focus ^t7k2m3");
	const back = parseLine(line)!;
	assert.deepEqual(tagsOf(back.note), ["focus"]);
	assert.equal(back.id, "t7k2m3");
	assert.equal(back.rating, 5);
	const untagged = parseLine(formatLine({ ...back, note: removeTag(back.note, "focus") }))!;
	assert.equal(untagged.note, "Worksheet");
	assert.equal(formatLine(untagged), "- 07:05 – 09:03 **School/Math** ★5 Worksheet ^t7k2m3");
});

test("a tag on a running line with no note", () => {
	const e = parseLine("- 14:10 – **School/Physics** ^t7k2m9")!;
	const line = formatLine({ ...e, note: addTag(e.note, "lab") });
	assert.equal(line, "- 14:10 – **School/Physics** #lab ^t7k2m9");
	assert.equal(parseLine(line)!.end, null);
	assert.deepEqual(tagsOf(parseLine(line)!.note), ["lab"]);
});
