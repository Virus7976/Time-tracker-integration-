import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanPath, ancestors, atDepth, slug, isUnder, Aliases, colourOf, lighten, normColour, matchPath, leafOf, parentOf, type PathRow } from "../src/core/paths";

const row = (path: string, o: Partial<PathRow> = {}): PathRow => ({ path, colour: "", goal: "", keywords: [], aliases: [], archived: false, ...o });

test("cleaning paths", () => {
	assert.equal(cleanPath(" School / Math //Homework/ "), "School/Math/Homework");
	assert.equal(cleanPath("a**b"), "ab");
	assert.equal(cleanPath("Code/C#"), "Code/C#");
	assert.equal(cleanPath("[[x]]|y"), "xy");
	assert.equal(cleanPath("  "), "");
	assert.equal(cleanPath("Two  spaces"), "Two spaces");
});

test("tree helpers", () => {
	assert.deepEqual(ancestors("School/Math/Homework"), ["School", "School/Math", "School/Math/Homework"]);
	assert.equal(atDepth("School/Math/Homework", 1), "School");
	assert.equal(atDepth("School/Math/Homework", 2), "School/Math");
	assert.equal(atDepth("School", 3), "School");
	assert.equal(leafOf("School/Math"), "Math");
	assert.equal(parentOf("School/Math"), "School");
	assert.equal(isUnder("school/math/x", "School/Math"), true);
	assert.equal(isUnder("School/Mathematics", "School/Math"), false);
	assert.equal(slug("Body Care/Éating!"), "body-care-eating");
	assert.equal(slug("学校/数学"), "学校-数学");
});

test("aliases resolve old names, carry children and follow chains", () => {
	const a = new Aliases([row("Body/Eating", { aliases: ["Mix eating ect", "Eat"] }), row("Work", { aliases: ["Job"] }), row("Job2", { aliases: ["Work2"] }), row("Final", { aliases: ["Job2"] })]);
	assert.equal(a.resolve("Mix eating ect"), "Body/Eating");
	assert.equal(a.resolve("eat"), "Body/Eating");
	assert.equal(a.resolve("Job/Meetings"), "Work/Meetings");
	assert.equal(a.resolve("Work2"), "Final");
	assert.equal(a.resolve("Other"), "Other");
	const loop = new Aliases([row("A", { aliases: ["B"] }), row("B", { aliases: ["A"] })]);
	assert.ok(["A", "B"].includes(loop.resolve("A")));
});

test("colours: own, else inherited and lighter per level", () => {
	const rows = new Map([["school", row("School", { colour: "#4C7BD9" })], ["school/art", row("School/Art", { colour: "#ff0000" })]]);
	assert.equal(colourOf("School", rows), "#4c7bd9");
	assert.equal(colourOf("School/Math", rows), lighten("#4c7bd9", 0.18));
	assert.equal(colourOf("School/Math/Hw", rows), lighten("#4c7bd9", 0.36));
	assert.equal(colourOf("School/Art/Clay", rows), lighten("#ff0000", 0.18));
	assert.equal(colourOf("Phone", rows), "");
	assert.equal(normColour("#ABC"), "#aabbcc");
	assert.equal(normColour("red"), "");
	assert.equal(lighten("#000000", 0.5), "#808080");
});

test("fuzzy per segment: sch/ma, math hw, prefixes beat subsequences", () => {
	assert.ok(matchPath("sch/ma", "School/Math") > 0);
	assert.ok(matchPath("math hw", "School/Math/Homework") > 0);
	assert.ok(matchPath("ma", "School/Math") > 0, "a word may skip a segment");
	assert.equal(matchPath("ma/sch", "School/Math"), 0, "order counts");
	assert.equal(matchPath("xyz", "School/Math"), 0);
	assert.ok(matchPath("sch/ma", "School/Math") > matchPath("sch/ma", "School/Math/Homework"), "the shallower path wins");
	assert.ok(matchPath("math", "School/Math") > matchPath("math", "School/Mythical things"));
	assert.ok(matchPath("", "Anything") > 0);
});

test("keywords and old names match too", () => {
	assert.ok(matchPath("yt", "Phone", ["yt"]) > 0);
	assert.ok(matchPath("food", "Body/Eating", ["eat", "food", "Mix eating ect"]) > 0);
	assert.equal(matchPath("food", "Body/Eating", []), 0);
});
