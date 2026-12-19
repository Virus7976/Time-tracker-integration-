/**
 * Finds daily notes the way Obsidian does: Periodic Notes when it is on and has daily notes on, else the
 * core Daily notes settings, else the defaults. The shared settings can override each part.
 * Also fills a template for a new daily note, as core Templates does; Templater code is left as it is
 * for Templater to run.
 */
import type { DateFormatter } from "./dateFormat";
import { addDays } from "./time";
import { cleanFolder } from "./shared";

export interface DailyConfig {
	folder: string;
	format: string;
	/** Template note path, with or without ".md"; "" for none. */
	template: string;
	/** Where the settings came from, for the settings page. */
	source: "periodic-notes" | "daily-notes" | "default";
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const s = (v: unknown) => (typeof v === "string" ? v : "");

function safeJson(text: string | null): Json | null {
	if (!text) return null;
	try {
		return obj(JSON.parse(text));
	} catch {
		return null;
	}
}

export interface DailyFiles {
	/** .obsidian/daily-notes.json */
	dailyNotes: string | null;
	/** .obsidian/plugins/periodic-notes/data.json */
	periodicNotes: string | null;
	/** .obsidian/community-plugins.json (to know whether Periodic Notes is on) */
	communityPlugins: string | null;
}

/** Reads the daily note settings from the config files' text. */
export function dailyConfig(files: DailyFiles, over: { folder?: string; format?: string; template?: string } = {}): DailyConfig {
	let base: DailyConfig = { folder: "", format: "YYYY-MM-DD", template: "", source: "default" };
	let on: string[] = [];
	try {
		const p: unknown = files.communityPlugins ? JSON.parse(files.communityPlugins) : [];
		if (Array.isArray(p)) on = p.filter((x): x is string => typeof x === "string");
	} catch {
		on = [];
	}
	const pn = on.includes("periodic-notes") ? safeJson(files.periodicNotes) : null;
	const dn = safeJson(files.dailyNotes);
	let fromPn: DailyConfig | null = null;
	if (pn) {
		// Periodic Notes 0.x: { daily: { enabled, folder, format, template } }
		const d = obj(pn["daily"]);
		if (d && d["enabled"] === true) fromPn = { folder: s(d["folder"]), format: s(d["format"]), template: s(d["template"]), source: "periodic-notes" };
		// Periodic Notes 1.x: { calendarSets: [{ id, day: { enabled, folder, format, templatePath } }], activeCalendarSet }
		const sets = Array.isArray(pn["calendarSets"]) ? (pn["calendarSets"] as unknown[]).map(obj).filter((x): x is Json => !!x) : [];
		if (!fromPn && sets.length) {
			const active = sets.find((x) => x["id"] === pn["activeCalendarSet"]) ?? sets[0];
			const day = obj(active["day"]);
			if (day && day["enabled"] === true) fromPn = { folder: s(day["folder"]), format: s(day["format"]), template: s(day["templatePath"]), source: "periodic-notes" };
		}
	}
	if (fromPn) base = fromPn;
	else if (dn) base = { folder: s(dn["folder"]), format: s(dn["format"]), template: s(dn["template"]), source: "daily-notes" };
	return {
		folder: cleanFolder(over.folder || base.folder),
		format: (over.format || base.format || "YYYY-MM-DD").trim(),
		template: (over.template || base.template).trim(),
		source: base.source,
	};
}

/** The note path for a date: "Daily/2026-12-19.md". */
export function dailyPath(date: string, c: DailyConfig, f: DateFormatter): string {
	const name = f.format(date, c.format);
	return (c.folder ? c.folder + "/" : "") + name + ".md";
}

/** The date a note path stands for under this config, or null. */
export function dateOfDaily(path: string, c: DailyConfig, f: DateFormatter): string | null {
	if (!path.endsWith(".md")) return null;
	const pre = c.folder ? c.folder + "/" : "";
	if (pre && !path.startsWith(pre)) return null;
	return f.parse(path.slice(pre.length, -3), c.format);
}

export function templatePath(c: DailyConfig): string {
	if (!c.template) return "";
	return c.template.endsWith(".md") ? c.template : c.template + ".md";
}

export interface TemplateOptions {
	date: string;
	/** The new note's name (no folder, no ".md"). */
	title: string;
	/** Current time "HH:mm" for {{time}}. */
	time: string;
	/** Core Templates' date and time formats. */
	dateFormat?: string;
	timeFormat?: string;
}

/**
 * Fills a template the way core Daily notes and Templates do: {{title}}, {{date}}, {{time}},
 * {{date:FORMAT}}, {{time:FORMAT}}, {{yesterday}}, {{tomorrow}} and offsets like {{date+1d:FORMAT}}.
 * Templater code (<% … %>) is left untouched.
 */
export function fillTemplate(tpl: string, o: TemplateOptions, f: DateFormatter): string {
	const df = o.dateFormat || "YYYY-MM-DD";
	const tf = o.timeFormat || "HH:mm";
	// Leave Templater blocks alone.
	const parts = tpl.split(/(<%[\s\S]*?%>)/);
	return parts
		.map((part, i) => {
			if (i % 2 === 1) return part;
			return part.replace(/{{\s*(\w+)\s*(?:([+-])\s*(\d+)\s*([dwmy]))?\s*(?::([^}]*))?}}/gi, (all, name: string, sign?: string, n?: string, unit?: string, fmt?: string) => {
				const key = name.toLowerCase();
				let date = o.date;
				if (sign && n && unit) {
					const k = (sign === "-" ? -1 : 1) * +n;
					date = unit.toLowerCase() === "d" ? addDays(date, k) : unit.toLowerCase() === "w" ? addDays(date, 7 * k) : unit.toLowerCase() === "m" ? addMonths(date, k) : addMonths(date, 12 * k);
				}
				if (key === "title") return o.title;
				if (key === "date") return f.format(date, (fmt ?? "").trim() || df);
				if (key === "yesterday") return f.format(addDays(o.date, -1), (fmt ?? "").trim() || df);
				if (key === "tomorrow") return f.format(addDays(o.date, 1), (fmt ?? "").trim() || df);
				if (key === "time") return fmt && fmt.trim() ? timeFormat(o.time, fmt.trim()) : timeFormat(o.time, tf);
				return all;
			});
		})
		.join("");
}

function addMonths(date: string, n: number): string {
	const [y, m, d] = date.split("-").map(Number);
	const t = new Date(y, m - 1 + n, 1);
	const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
	t.setDate(Math.min(d, last));
	return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
}

/** "14:05" in HH, H, hh, h, mm, A, a. */
function timeFormat(hm: string, fmt: string): string {
	const [h, m] = hm.split(":").map(Number);
	const h12 = h % 12 || 12;
	return fmt.replace(/HH|H|hh|h|mm|m|A|a/g, (t) => {
		switch (t) {
			case "HH": return String(h).padStart(2, "0");
			case "H": return String(h);
			case "hh": return String(h12).padStart(2, "0");
			case "h": return String(h12);
			case "mm": return String(m).padStart(2, "0");
			case "m": return String(m);
			case "A": return h < 12 ? "AM" : "PM";
			case "a": return h < 12 ? "am" : "pm";
		}
		return t;
	});
}

/** True when a template has Templater code. */
export function hasTemplater(tpl: string): boolean {
	return /<%[\s\S]*?%>/.test(tpl);
}
