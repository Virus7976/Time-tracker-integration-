import { test } from "node:test";
import assert from "node:assert/strict";
import { MemVault, Clock, makeStore, DAILY_JSON } from "./helpers";
import { parseDoc } from "../src/core/doc";
import { Aliases } from "../src/core/paths";

const DAY = "Daily/2026-12-21.md";
const TEXT = [
	"# Time",
	"%% hours desk %%",
	"- 05:20 – 05:49 **claude** ^a",
	"- 05:49 – 06:10 **CLaude** ^b",
	"- 06:10 – 06:20 **CLaude/Sub** ^c",
	"- 06:20 – 06:30 **CLaudeX** ^d",
	"- 06:30 – **Reading** ^e",
	"%% /hours desk %%",
	"",
].join("\n");

async function setup() {
	const v = new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, [DAY]: TEXT });
	const s = makeStore(v, new Clock("2026-12-21 07:00"));
	await s.loadShared();
	return { v, s };
}

test("a row's spelling wins over an entry's capitals; an old name still wins over a row", () => {
	const row = (path: string, aliases: string[] = []) => ({ path, colour: "", goal: "", keywords: [], aliases, archived: false });
	const a = new Aliases([row("claude"), row("Work", ["claude/old"])]);
	assert.equal(a.resolve("CLaude"), "claude");
	assert.equal(a.resolve("CLAUDE/Sub"), "claude/Sub");
	assert.equal(a.resolve("CLaudeX"), "CLaudeX", "a longer name that starts the same is another path");
	assert.equal(a.resolve("Claude/Old"), "Work");
	assert.equal(new Aliases().resolve("CLaude"), "CLaude", "no row: the text as written");
});

test("renaming only the capitals (CLaude to claude) shows every entry the new way, children too", async () => {
	const { v, s } = await setup();
	const before = await s.day("2026-12-21");
	assert.deepEqual(before.entries.map((e) => e.shown), ["claude", "CLaude", "CLaude/Sub", "CLaudeX", "Reading"]);
	await s.rename("CLaude", "claude");
	const d = await s.day("2026-12-21");
	assert.deepEqual(d.entries.map((e) => e.shown), ["claude", "claude", "claude/Sub", "CLaudeX", "Reading"]);
	assert.equal(d.rolled.get("claude"), 29 + 21 + 10);
	assert.equal(d.rolled.get("claudex"), 10, "CLaudeX is not touched");
	const recents = await s.recents();
	assert.ok(recents.includes("claude") && !recents.includes("CLaude"), `recents: ${recents.join(", ")}`);
	assert.equal(recents.filter((p) => p.toLowerCase() === "claude").length, 1);
	assert.ok(s.knownPaths().includes("claude") && !s.knownPaths().includes("CLaude"));
	assert.equal(v.get(DAY), TEXT, "the day note's lines are not rewritten");
});

test("a case-only rename keeps the row's colour and moves child rows", async () => {
	const { s } = await setup();
	await s.saveRow({ path: "CLaude", colour: "#2fa36b", goal: "1h", keywords: ["ai"], aliases: [], archived: false });
	await s.saveRow({ path: "CLaude/Sub", colour: "#123456", goal: "", keywords: [], aliases: [], archived: false });
	await s.rename("CLaude", "Claude");
	assert.equal(s.row("claude").path, "Claude");
	assert.equal(s.row("claude").colour, "#2fa36b");
	assert.deepEqual(s.row("claude").keywords, ["ai"]);
	assert.equal(s.row("claude/sub").path, "Claude/Sub");
	assert.equal(s.row("claude/sub").colour, "#123456");
	assert.equal(s.rowMap().size, 2, "no second row for the old spelling");
	const d = await s.day("2026-12-21");
	assert.deepEqual(d.entries.map((e) => e.shown).slice(0, 4), ["Claude", "Claude", "Claude/Sub", "CLaudeX"]);
});

test("renaming into another path merges; children follow; a name that only starts the same does not", async () => {
	const { s } = await setup();
	await s.rename("CLaude", "AI/Claude");
	const d = await s.day("2026-12-21");
	assert.deepEqual(d.entries.map((e) => e.shown), ["AI/Claude", "AI/Claude", "AI/Claude/Sub", "CLaudeX", "Reading"]);
	assert.equal(d.rolled.get("ai/claude"), 60);
});

test("an empty bullet in the list is not an unreadable line; other odd lines are, with where they are", async () => {
	const text = ["# Time", "%% hours desk %%", "- 05:20 – 05:49 **claude** ^a", "- ", "-", "  * ", "- 05:49 CLaude", "%% /hours desk %%", ""].join("\n");
	const p = parseDoc(text, "2026-12-21");
	assert.deepEqual(p.bad.map((b) => [b.line, b.text]), [[6, "- 05:49 CLaude"]]);
	const v = new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, [DAY]: text });
	const s = makeStore(v, new Clock("2026-12-21 07:00"));
	await s.loadShared();
	assert.equal((await s.day("2026-12-21")).bad, 1);
	assert.deepEqual(await s.badLines("2026-12-21"), [{ path: DAY, line: 6, text: "- 05:49 CLaude", conflict: false }]);
});
