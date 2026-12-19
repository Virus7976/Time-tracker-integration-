import { test } from "node:test";
import assert from "node:assert/strict";
import { Lines } from "../src/core/text";
import { readFrontmatter, setKey, removeKey, keysOf, yamlText, splitComment, fmRange } from "../src/core/frontmatter";

const JAKE = "---\ntags:\n  - daily\nm_log:\nb_log:\n---\n# My Thoughts\n...his writing...\n";

test("Lines keep every line ending byte for byte", () => {
	for (const t of ["a\nb\n", "a\r\nb\r\n", "a\nb", "a\r\nb\nc\r\n", "", "\n", "x"]) assert.equal(new Lines(t).toString(), t, JSON.stringify(t));
	const l = new Lines("a\r\nb\r\n");
	assert.equal(l.eol, "\r\n");
	l.insert(1, "new");
	assert.equal(l.toString(), "a\r\nnew\r\nb\r\n");
	const m = new Lines("a\nb");
	m.insert(2, "c");
	assert.equal(m.toString(), "a\nb\nc", "a note with no final break keeps none");
	m.remove(2);
	assert.equal(m.toString(), "a\nb");
});

test("setting new keys adds them at the end and changes nothing else", () => {
	const l = new Lines(JAKE);
	setKey(l, "time-total", "412");
	setKey(l, "time-school", "238");
	assert.equal(l.toString(), "---\ntags:\n  - daily\nm_log:\nb_log:\ntime-total: 412\ntime-school: 238\n---\n# My Thoughts\n...his writing...\n");
});

test("changing a key changes only its line, keeps a comment, and reports no change when equal", () => {
	const l = new Lines("---\na: 1\ntime-total: 5   # mine\nz:\n---\nbody\n");
	assert.equal(setKey(l, "time-total", "7"), true);
	assert.equal(l.toString(), "---\na: 1\ntime-total: 7 # mine\nz:\n---\nbody\n");
	assert.equal(setKey(l, "time-total", "7"), false);
	const m = new Lines("---\nx: 1\n---\n");
	assert.equal(setKey(m, "x", "1"), false);
});

test("a key with a block value is replaced as a whole", () => {
	const l = new Lines("---\ntime-total:\n  - 1\n  - 2\nnext: a\n---\n");
	setKey(l, "time-total", "9");
	assert.equal(l.toString(), "---\ntime-total: 9\nnext: a\n---\n");
});

test("a note with no front matter gets one at the top", () => {
	const l = new Lines("# Title\ntext\n");
	setKey(l, "time-total", "3");
	assert.equal(l.toString(), "---\ntime-total: 3\n---\n# Title\ntext\n");
	const e = new Lines("");
	setKey(e, "k", "1");
	assert.equal(e.toString(), "---\nk: 1\n---\n");
});

test("CRLF front matter stays CRLF", () => {
	const l = new Lines("---\r\ntags: [daily]\r\n---\r\nbody\r\n");
	setKey(l, "time-total", "60");
	assert.equal(l.toString(), "---\r\ntags: [daily]\r\ntime-total: 60\r\n---\r\nbody\r\n");
});

test("removing a key removes only its lines", () => {
	const l = new Lines("---\na: 1\ntime-phone: 42\nb:\n  - x\n---\n");
	assert.equal(removeKey(l, "time-phone"), true);
	assert.equal(removeKey(l, "nope"), false);
	assert.equal(l.toString(), "---\na: 1\nb:\n  - x\n---\n");
	removeKey(l, "b");
	assert.equal(l.toString(), "---\na: 1\n---\n");
});

test("reading values: scalars, quotes, comments, flow lists and maps, block lists", () => {
	const f = readFrontmatter('---\nstorage: daily-note          # daily-note | month\nawake: "06:30-22:30"\nkeys: [total, untracked, "good"]\ndevices: { phone: America/Edmonton, desk: Europe/Paris }\ndays:\n  - 2026-12-25\n  - 2026-12-26\nempty:\nq: \'it\'\'s\'\n---\n');
	assert.equal(f["storage"], "daily-note");
	assert.equal(f["awake"], "06:30-22:30");
	assert.deepEqual(f["keys"], ["total", "untracked", "good"]);
	assert.deepEqual(f["devices"], { phone: "America/Edmonton", desk: "Europe/Paris" });
	assert.deepEqual(f["days"], ["2026-12-25", "2026-12-26"]);
	assert.equal(f["empty"], "");
	assert.equal(f["q"], "it's");
	assert.deepEqual(keysOf(new Lines("---\na: 1\nb:\n  - x\nc: 2\n---\n")), ["a", "b", "c"]);
});

test("a list at the key's own indent belongs to the key", () => {
	const f = readFrontmatter("---\ntags:\n- daily\n- log\nnext: 1\n---\n");
	assert.deepEqual(f["tags"], ["daily", "log"]);
	assert.equal(f["next"], "1");
});

test("no front matter, unclosed front matter and a BOM", () => {
	assert.equal(fmRange(new Lines("text")), null);
	assert.equal(fmRange(new Lines("---\na: 1\nno close")), null);
	assert.deepEqual(fmRange(new Lines("\uFEFF---\na: 1\n---\n")), [0, 2]);
});

test("yamlText quotes only when it must", () => {
	assert.equal(yamlText(412), "412");
	assert.equal(yamlText(3.64), "3.6");
	assert.equal(yamlText("daily-note"), "daily-note");
	assert.equal(yamlText("06:30-22:30"), "06:30-22:30");
	assert.equal(yamlText("a: b"), '"a: b"');
	assert.equal(yamlText("true"), '"true"');
	assert.equal(yamlText("#x"), '"#x"');
	assert.equal(yamlText(""), '""');
	assert.equal(yamlText(["total", "paths"]), "[total, paths]");
	assert.equal(yamlText({ phone: "America/Edmonton" }), "{ phone: America/Edmonton }");
	assert.deepEqual(splitComment('"a # b" # c'), ['"a # b"', "# c"]);
});
