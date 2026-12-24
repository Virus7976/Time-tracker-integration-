import { test } from "node:test";
import assert from "node:assert/strict";
import { MemVault, Clock, makeStore, DAILY_JSON } from "./helpers";
import { attributesUpdate, conflictZones, GIT_ATTRIBUTES, mayHaveConflict, OLD_GIT_ATTRIBUTES, resolveConflicts } from "../src/core/conflict";
import { parseDoc } from "../src/core/doc";
import { keepsTheirText } from "../src/core/safety";
import { Lines } from "../src/core/text";
import { SHARED_PATH } from "../src/core/shared";

const PATH = "Daily/2026-12-21.md";

/** Jake's note after repeated bad merges: nested markers, a diff3 base marker, never closed in order. */
const JAKE = [
	"# Time",
	"```hours",
	"```",
	"",
	"%% hours phone %%",
	"- 15:06 – 15:48 **school** ★1 ^tf7akcu",
	"<<<<<<< HEAD",
	"- 15:48 – 16:13 **school** ★1 ^thitait",
	"=======",
	"- 15:48 – 16:11 **school** ★1 ^thitait",
	"- 16:12 – 16:13 **Friends** ^tdapqiq",
	"<<<<<<< HEAD",
	"- 20:12 – 21:04 **school** ★5 Math #Math ^t43hry5",
	"=======",
	"- 20:12 – 21:04 **school** ★5 ^t43hry5",
	"- 21:06 – 21:47 **Daily Tasks** ★1 Just wasted time ^tfz7ybv",
	"||||||| origin/main",
	"<<<<<<< HEAD",
	"||||||| origin/main",
	"=======",
	"## 2026-12-21",
	"- 05:20 – **claude** ^tzrq49l",
	"- 07:03 – 08:17 **school** #Math ^tlzjj45",
	">>>>>>> origin/main",
	"%% /hours phone %%",
	"",
	"# Notes",
	"my own words",
	"",
].join("\n");

const MERGED_PHONE = [
	"%% hours phone %%",
	"- 05:20 – **claude** ^tzrq49l",
	"- 07:03 – 08:17 **school** #Math ^tlzjj45",
	"- 15:06 – 15:48 **school** ★1 ^tf7akcu",
	"- 15:48 – 16:13 **school** ★1 ^thitait",
	"- 16:12 – 16:13 **Friends** ^tdapqiq",
	"- 20:12 – 21:04 **school** ★5 Math #Math ^t43hry5",
	"- 21:06 – 21:47 **Daily Tasks** ★1 Just wasted time ^tfz7ybv",
	"%% /hours phone %%",
].join("\n");

function vault(extra: Record<string, string> = {}) {
	return new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, ...extra });
}

test("Jake's note: nested and diff3 markers merge into one copy of every entry, in time order", () => {
	const r = resolveConflicts(JAKE, "2026-12-21");
	assert.ok(r);
	assert.equal(r.text, "# Time\n```hours\n```\n\n" + MERGED_PHONE + "\n\n# Notes\nmy own words\n");
	assert.equal(r.entries, 6, "the six entries the conflict held (the one above it was never in doubt)");
	assert.equal(resolveConflicts(r.text, "2026-12-21"), null, "a second run finds nothing");
	assert.ok(keepsTheirText(JAKE, r.text), "the safety check lets the merge through");
});

test("store: the day reads merged at once, the file is written once, a second run changes nothing", async () => {
	const merged: [string, number][] = [];
	const v = vault({ [PATH]: JAKE });
	const s = makeStore(v, new Clock("2026-12-21 22:00"), "desk", { onConflictMerged: (p, n) => merged.push([p, n]) });
	await s.loadShared();
	const day = await s.day("2026-12-21");
	assert.equal(day.bad, 0, "no 'could not be read' for a conflict that merges by itself");
	assert.equal(day.entries.length, 7);
	assert.deepEqual(await s.badLines("2026-12-21"), []);
	assert.equal(v.writes.get(PATH) ?? 0, 0, "reading writes nothing");
	assert.equal(await s.resolveFile(PATH), 6);
	const writes = v.writes.get(PATH);
	assert.ok(writes, "written (then the totals, as this device writes them)");
	assert.deepEqual(merged, [[PATH, 6]]);
	assert.ok(!/^(<{7}|={7}|>{7}|\|{7})/m.test(v.get(PATH)!));
	assert.equal(await s.resolveFile(PATH), -1);
	assert.equal(v.writes.get(PATH), writes, "idempotent: no second write");
	assert.equal(merged.length, 1, "one notice");
});

test("a conflict with the person's own text in it is left alone, and Fix says it is a sync conflict", async () => {
	const text = [
		"# Time",
		"%% hours phone %%",
		"- 08:00 – 09:00 **A** ^a",
		"<<<<<<< HEAD",
		"- 09:00 – 10:00 **B** ^b",
		"I wrote this on the desk",
		"=======",
		"- 09:00 – 10:30 **B** ^b",
		">>>>>>> origin/main",
		"%% /hours phone %%",
		"",
	].join("\n");
	assert.equal(resolveConflicts(text, "2026-12-21"), null);
	assert.ok(!keepsTheirText(text, text.replace("<<<<<<< HEAD\n", "")), "dropping its markers would be refused");
	const v = vault({ [PATH]: text });
	const s = makeStore(v, new Clock("2026-12-21 22:00"));
	await s.loadShared();
	assert.equal(await s.resolveFile(PATH), -1);
	assert.equal(v.get(PATH), text);
	const bad = await s.badLines("2026-12-21");
	assert.deepEqual(bad.map((b) => [b.line, b.conflict]), [[3, true], [5, false], [6, true], [8, true]]);
});

test("a conflict of ours is merged even with one of the person's beside it", () => {
	const text = [
		"<<<<<<< HEAD",
		"my words",
		"=======",
		"their words",
		">>>>>>> origin/main",
		"# Time",
		"%% hours phone %%",
		"<<<<<<< HEAD",
		"- 09:00 – 10:00 **B** ^b",
		"=======",
		"- 09:00 – 10:30 **B** ^b",
		">>>>>>> origin/main",
		"%% /hours phone %%",
	].join("\n");
	const r = resolveConflicts(text, "2026-12-21");
	assert.ok(r);
	assert.equal(r.text, ["<<<<<<< HEAD", "my words", "=======", "their words", ">>>>>>> origin/main", "# Time", "%% hours phone %%", "- 09:00 – 10:30 **B** ^b", "%% /hours phone %%"].join("\n"));
	assert.ok(keepsTheirText(text, r.text));
});

test("tags join, and a running line loses to an ended one on either side", () => {
	const text = (a: string, b: string) => ["%% hours phone %%", "<<<<<<< HEAD", a, "=======", b, ">>>>>>> origin/main", "%% /hours phone %%", ""].join("\n");
	const one = (t: string) => parseDoc(resolveConflicts(t, "2026-12-21")!.text, "2026-12-21").entries;
	// Same end, both rated with a note: HEAD's line, with the other's tag added.
	assert.equal(one(text("- 20:12 – 21:04 **school** ★5 Math #Math ^x", "- 20:12 – 21:04 **school** ★5 Algebra #Work ^x"))[0].note, "Math #Math #Work");
	// A bare line takes the other's rating and note.
	const filled = one(text("- 20:12 – 21:04 **school** ^x", "- 20:12 – 21:04 **school** ★3 #Math ^x"))[0];
	assert.deepEqual([filled.rating, filled.note], [3, "#Math"]);
	for (const [a, b] of [
		["- 05:20 – **claude** ^y", "- 05:20 – 06:00 **claude** ^y"],
		["- 05:20 – 06:00 **claude** ^y", "- 05:20 – **claude** ^y"],
	]) {
		const es = one(text(a, b));
		assert.equal(es.length, 1);
		assert.equal(es[0].end, 360, "the ended line wins");
	}
	// Both ended: the later end.
	assert.equal(one(text("- 15:48 – 16:11 **s** ^z", "- 15:48 – 16:13 **s** ^z"))[0].end, 16 * 60 + 13);
});

test("each side with its own region markers: one region, one copy of each", () => {
	const text = [
		"# Time",
		"<<<<<<< HEAD",
		"%% hours phone %%",
		"- 08:00 – 09:00 **A** ^a",
		"%% /hours phone %%",
		"=======",
		"%% hours phone %%",
		"- 08:00 – 09:00 **A** ^a",
		"- 09:00 – 10:00 **B** ^b",
		"%% /hours phone %%",
		">>>>>>> origin/main",
		"",
		"%% hours desk %%",
		"- 11:00 – 12:00 **C** ^c",
		"%% /hours desk %%",
		"",
	].join("\n");
	const r = resolveConflicts(text, "2026-12-21");
	assert.ok(r);
	assert.equal(r.text, ["# Time", "%% hours phone %%", "- 08:00 – 09:00 **A** ^a", "- 09:00 – 10:00 **B** ^b", "%% /hours phone %%", "", "%% hours desk %%", "- 11:00 – 12:00 **C** ^c", "%% /hours desk %%", ""].join("\n"));
	assert.equal(r.entries, 2);
});

test("a lone leftover marker inside a region goes; one in the person's text stays", () => {
	const text = "# Time\n%% hours phone %%\n- 08:00 – 09:00 **A** ^a\n>>>>>>> origin/main\n%% /hours phone %%\n\n>>>>>>> a quote of mine\n";
	const r = resolveConflicts(text, "2026-12-21");
	assert.ok(r);
	assert.equal(r.text, "# Time\n%% hours phone %%\n- 08:00 – 09:00 **A** ^a\n%% /hours phone %%\n\n>>>>>>> a quote of mine\n");
	assert.equal(r.entries, 0);
	assert.deepEqual(conflictZones(new Lines(r.text)).map((z) => z.ours), [false]);
});

test("a month file: the conflict spans day headings, entries go back under their days", () => {
	const text = [
		"%% hours phone %%",
		"## 2026-12-20",
		"- 08:00 – 09:00 **A** ^a",
		"<<<<<<< HEAD",
		"## 2026-12-21",
		"- 10:00 – 11:00 **B** ^b",
		"=======",
		"- 09:00 – 09:30 **X** ^x",
		"## 2026-12-21",
		"- 10:00 – 11:15 **B** ^b",
		">>>>>>> origin/main",
		"- 12:00 – 13:00 **C** ^c",
		"%% /hours phone %%",
		"",
	].join("\n");
	const r = resolveConflicts(text, "");
	assert.ok(r);
	assert.equal(r.text, ["%% hours phone %%", "## 2026-12-20", "- 08:00 – 09:00 **A** ^a", "- 09:00 – 09:30 **X** ^x", "## 2026-12-21", "- 10:00 – 11:15 **B** ^b", "- 12:00 – 13:00 **C** ^c", "%% /hours phone %%", ""].join("\n"));
});

test("a write to a note with a conflict merges it first: no markers kept, nothing doubled", async () => {
	const v = vault({ [PATH]: JAKE });
	const c = new Clock("2026-12-21 22:00");
	const s = makeStore(v, c);
	await s.loadShared();
	await s.start("Reading");
	const text = v.get(PATH)!;
	assert.ok(!/^(<{7}|={7}|>{7}|\|{7})/m.test(text));
	assert.ok(text.includes(MERGED_PHONE), "phone's lines merged, once each");
	const es = parseDoc(text, "2026-12-21").entries;
	assert.equal(new Set(es.map((e) => e.device + e.id)).size, es.length);
	assert.equal(es.filter((e) => e.device === "desk").length, 1);
	assert.ok(text.endsWith("# Notes\nmy own words\n"));
});

test("an entry on another day inside a daily note's conflict is left for the person", () => {
	const text = ["%% hours phone %%", "<<<<<<< HEAD", "- 08:00 – 09:00 **A** ^a", "=======", "## 2026-12-22", "- 08:00 – 09:00 **A** ^a", ">>>>>>> origin/main", "%% /hours phone %%"].join("\n");
	assert.equal(resolveConflicts(text, "2026-12-21"), null);
});

test("CRLF notes stay CRLF", () => {
	const text = "%% hours phone %%\r\n<<<<<<< HEAD\r\n- 08:00 – 09:00 **A** ^a\r\n=======\r\n- 08:00 – 09:30 **A** ^a\r\n>>>>>>> origin/main\r\n%% /hours phone %%\r\n";
	assert.equal(resolveConflicts(text, "2026-12-21")!.text, "%% hours phone %%\r\n- 08:00 – 09:30 **A** ^a\r\n%% /hours phone %%\r\n");
});

/** Jake's 2026-12-23 month file after git's union merge: the phone and the desk changed one entry. */
const UNION_MONTH = [
	"---", "tags: [hours-log]", "month: 2026-12", "---", "",
	"%% hours desk %%", "## 2026-12-23",
	"- 07:00 – 08:48 **sleep** ^tsleep01",
	"- 08:48 – 09:44 **school** ★5 ^th5fmwb",
	"- 08:48 – 09:41 **school** ★5 #physics ^th5fmwb",
	"- 09:41 – **school** ^twyqlyv",
	"%% /hours desk %%", "",
].join("\n");

test("a union merge keeps each entry once, the fuller line", () => {
	assert.ok(mayHaveConflict(UNION_MONTH));
	const r = resolveConflicts(UNION_MONTH, "")!;
	const ids = r.text.split("\n").filter((t) => t.includes("^th5fmwb"));
	assert.equal(ids.length, 1, r.text);
	assert.ok(ids[0].includes("09:44") && ids[0].includes("#physics") && ids[0].includes("★5"), ids[0]);
	assert.ok(r.text.includes("- 09:41 – **school** ^twyqlyv"));
	assert.ok(r.text.includes("^tsleep01"));
	assert.ok(r.text.startsWith("---\ntags: [hours-log]\nmonth: 2026-12\n---\n"));
	assert.equal(r.entries, 1, "one entry was twice");
	assert.equal(resolveConflicts(r.text, ""), null, "a second run finds nothing");
	assert.ok(keepsTheirText(UNION_MONTH, r.text));
});

test("one id on two devices is not a twin", () => {
	const text = ["%% hours desk %%", "## 2026-12-23", "- 08:00 – 09:00 **A** ^ta", "%% /hours desk %%",
		"%% hours phone %%", "## 2026-12-23", "- 08:00 – 09:00 **A** ^ta", "%% /hours phone %%", ""].join("\n");
	assert.equal(resolveConflicts(text, ""), null);
});

test("a month file with twins is merged on write", async () => {
	const path = "Obsi/ObsiTime/2026-12.md";
	const v = vault({ [SHARED_PATH]: "---\nstorage: month\n---\n", [path]: UNION_MONTH });
	const s = makeStore(v, new Clock("2026-12-23 10:00"));
	await s.loadShared();
	await s.start("Reading");
	assert.equal(v.get(path)!.split("\n").filter((t) => t.includes("^th5fmwb")).length, 1, v.get(path)!);
});

test("the folder gets .gitattributes once and never overwritten", async () => {
	const v = vault({ [SHARED_PATH]: "---\nstorage: month\n---\n" });
	await makeStore(v, new Clock("2026-12-23 10:00")).loadShared();
	assert.equal(v.get("Obsi/ObsiTime/.gitattributes"), GIT_ATTRIBUTES);
	const mine = vault({ [SHARED_PATH]: "---\nstorage: month\n---\n", "Obsi/ObsiTime/.gitattributes": "*.md text\n" });
	await makeStore(mine, new Clock("2026-12-23 10:00")).loadShared();
	assert.equal(mine.get("Obsi/ObsiTime/.gitattributes"), "*.md text\n");
	const fresh = vault();
	await makeStore(fresh, new Clock("2026-12-23 10:00")).loadShared();
	assert.equal(fresh.get("Obsi/ObsiTime/.gitattributes"), undefined, "no settings file yet: the vault is not set up");
});

test(".gitattributes names only the time files, anchored to the folder", () => {
	const rules = GIT_ATTRIBUTES.split("\n").filter((t) => t && !t.startsWith("#"));
	assert.ok(rules.every((t) => t.startsWith("/") && t.endsWith(" merge=union")), rules.join("\n"));
	assert.ok(!rules.includes("*.md merge=union"), "no longer every note at any depth");
});

test("the old generated .gitattributes is brought up to date; one the person changed is not", async () => {
	assert.equal(attributesUpdate(OLD_GIT_ATTRIBUTES), GIT_ATTRIBUTES);
	assert.equal(attributesUpdate(OLD_GIT_ATTRIBUTES.replace(/\n/g, "\r\n")), GIT_ATTRIBUTES.replace(/\n/g, "\r\n"), "CRLF stays CRLF");
	assert.equal(attributesUpdate(OLD_GIT_ATTRIBUTES + "*.png binary\n"), null);
	assert.equal(attributesUpdate(GIT_ATTRIBUTES), null, "the new one is left alone");
	const old = vault({ [SHARED_PATH]: "---\nstorage: month\n---\n", "Obsi/ObsiTime/.gitattributes": OLD_GIT_ATTRIBUTES });
	await makeStore(old, new Clock("2026-12-23 10:00")).loadShared();
	assert.equal(old.get("Obsi/ObsiTime/.gitattributes"), GIT_ATTRIBUTES);
	const edited = OLD_GIT_ATTRIBUTES + "# mine\n";
	const theirs = vault({ [SHARED_PATH]: "---\nstorage: month\n---\n", "Obsi/ObsiTime/.gitattributes": edited });
	await makeStore(theirs, new Clock("2026-12-23 10:00")).loadShared();
	assert.equal(theirs.get("Obsi/ObsiTime/.gitattributes"), edited);
});
