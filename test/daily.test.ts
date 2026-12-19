import { test } from "node:test";
import assert from "node:assert/strict";
import { plainFormatter as f } from "../src/core/dateFormat";
import { dailyConfig, dailyPath, dateOfDaily, fillTemplate, templatePath, hasTemplater } from "../src/core/daily";

test("date formats like moment", () => {
	assert.equal(f.format("2026-12-19", "YYYY-MM-DD"), "2026-12-19");
	assert.equal(f.format("2026-12-19", "YYYY/MM/dddd, MMMM Do"), "2026/12/Saturday, December 19th");
	assert.equal(f.format("2026-01-03", "D MMM YY ddd"), "3 Jan 26 Sat");
	assert.equal(f.format("2026-12-19", "[Week] WW, gggg-[W]ww"), "Week 51, 2026-W51");
	assert.equal(f.format("2027-01-01", "GGGG-[W]WW"), "2026-W53");
	assert.equal(f.format("2026-12-21", "Do"), "21st");
	assert.equal(f.format("2026-12-11", "Do"), "11th");
	assert.equal(f.format("2026-02-05", "DDDD"), "036");
});

test("parsing a note name back to its date, strictly", () => {
	assert.equal(f.parse("2026-12-19", "YYYY-MM-DD"), "2026-12-19");
	assert.equal(f.parse("2026/12/Saturday, December 19th", "YYYY/MM/dddd, MMMM Do"), "2026-12-19");
	assert.equal(f.parse("2026/12/Friday, December 19th", "YYYY/MM/dddd, MMMM Do"), null, "wrong weekday");
	assert.equal(f.parse("2026-02-30", "YYYY-MM-DD"), null);
	assert.equal(f.parse("2026-12-19 extra", "YYYY-MM-DD"), null);
	assert.equal(f.parse("19.12.2026", "DD.MM.YYYY"), "2026-12-19");
	assert.equal(f.parse("Notes", "YYYY-MM-DD"), null);
});

test("daily config: core Daily notes, Periodic Notes 0.x and 1.x, overrides, broken files", () => {
	const dn = JSON.stringify({ folder: "Daily", format: "YYYY-MM-DD", template: "Templates/Daily Note Template" });
	assert.deepEqual(dailyConfig({ dailyNotes: dn, periodicNotes: null, communityPlugins: null }), { folder: "Daily", format: "YYYY-MM-DD", template: "Templates/Daily Note Template", source: "daily-notes" });
	const pn0 = JSON.stringify({ daily: { enabled: true, folder: "Journal/", format: "YYYY/MM/DD", template: "T/day" } });
	assert.deepEqual(dailyConfig({ dailyNotes: dn, periodicNotes: pn0, communityPlugins: '["periodic-notes"]' }), { folder: "Journal", format: "YYYY/MM/DD", template: "T/day", source: "periodic-notes" });
	assert.equal(dailyConfig({ dailyNotes: dn, periodicNotes: pn0, communityPlugins: "[]" }).source, "daily-notes", "Periodic Notes turned off");
	const pn1 = JSON.stringify({ activeCalendarSet: "b", calendarSets: [{ id: "a", day: { enabled: true, folder: "A", format: "X" } }, { id: "b", day: { enabled: true, folder: "B", format: "DD-MM-YYYY", templatePath: "T.md" } }] });
	assert.deepEqual(dailyConfig({ dailyNotes: null, periodicNotes: pn1, communityPlugins: '["periodic-notes"]' }), { folder: "B", format: "DD-MM-YYYY", template: "T.md", source: "periodic-notes" });
	const off = JSON.stringify({ daily: { enabled: false, folder: "X" } });
	assert.equal(dailyConfig({ dailyNotes: dn, periodicNotes: off, communityPlugins: '["periodic-notes"]' }).folder, "Daily");
	assert.deepEqual(dailyConfig({ dailyNotes: "{broken", periodicNotes: "nope", communityPlugins: "{" }), { folder: "", format: "YYYY-MM-DD", template: "", source: "default" });
	assert.deepEqual(dailyConfig({ dailyNotes: dn, periodicNotes: null, communityPlugins: null }, { folder: "Days", format: "DD.MM.YYYY", template: "" }), { folder: "Days", format: "DD.MM.YYYY", template: "Templates/Daily Note Template", source: "daily-notes" });
	assert.equal(dailyConfig({ dailyNotes: JSON.stringify({ folder: "", format: "" }), periodicNotes: null, communityPlugins: null }).format, "YYYY-MM-DD");
});

test("daily paths both ways", () => {
	const c = { folder: "Daily", format: "YYYY/MM/YYYY-MM-DD", template: "", source: "default" as const };
	assert.equal(dailyPath("2026-12-19", c, f), "Daily/2026/12/2026-12-19.md");
	assert.equal(dateOfDaily("Daily/2026/12/2026-12-19.md", c, f), "2026-12-19");
	assert.equal(dateOfDaily("Other/2026-12-19.md", c, f), null);
	assert.equal(dateOfDaily("Daily/2026/12/notes.md", c, f), null);
	const root = { folder: "", format: "YYYY-MM-DD", template: "", source: "default" as const };
	assert.equal(dailyPath("2026-12-19", root, f), "2026-12-19.md");
	assert.equal(dateOfDaily("2026-12-19.md", root, f), "2026-12-19");
	assert.equal(templatePath({ ...root, template: "Templates/Day" }), "Templates/Day.md");
	assert.equal(templatePath({ ...root, template: "Templates/Day.md" }), "Templates/Day.md");
});

test("filling a template: core tokens filled, Templater code left for Templater", () => {
	const tpl = "---\ndate: {{date}}\n---\n# {{title}}\nMade {{time}} · {{date:dddd D MMMM}} · {{yesterday}} / {{tomorrow}} · {{date+7d:YYYY-MM-DD}} · {{time:h:mm A}}\n<% tp.date.now(\"YYYY-MM-DD\") %> <% tp.file.title %>\n{{unknown}}\n";
	const out = fillTemplate(tpl, { date: "2026-12-19", title: "2026-12-19", time: "14:05" }, f);
	assert.equal(out, "---\ndate: 2026-12-19\n---\n# 2026-12-19\nMade 14:05 · Saturday 19 December · 2026-12-18 / 2026-12-20 · 2026-12-26 · 2:05 PM\n<% tp.date.now(\"YYYY-MM-DD\") %> <% tp.file.title %>\n{{unknown}}\n");
	assert.equal(fillTemplate("{{date}}", { date: "2026-12-19", title: "", time: "00:00", dateFormat: "DD/MM/YYYY" }, f), "19/12/2026");
	assert.equal(fillTemplate("<% {{date}} %>", { date: "2026-12-19", title: "", time: "00:00" }, f), "<% {{date}} %>");
	assert.equal(hasTemplater("a <%* x %> b"), true);
	assert.equal(hasTemplater("{{date}}"), false);
});
