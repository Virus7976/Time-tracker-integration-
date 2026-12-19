/**
 * The ```hours``` code block. Empty, it shows the day of the note it is in (or today): the bar, totals by
 * path, worth-it time and the entries. Options, one per line:
 *
 *   range: day | week | month
 *   date: 2026-12-19 | today | yesterday
 *   from: 2026-12-01
 *   to: 2026-12-31
 *   show: bar, totals, worth, list
 *   path: School
 */
import { Component, MarkdownRenderChild } from "obsidian";
import { sumDays, type Day } from "./core/day";
import { ancestors, cleanPath, isUnder } from "./core/paths";
import { addDays, daysBetween, duration, isYmd, monthEndOf, monthStartOf, parseYmd, weekStartOf } from "./core/time";
import { dayBar, totalsTree, worthLine } from "./render";
import { editEntry, entryRow, fillGap, gapRow } from "./rows";
import type HoursPlugin from "./main";

const SHOW = ["bar", "totals", "worth", "list"] as const;
type Show = (typeof SHOW)[number];

export interface BlockOptions {
	range: "day" | "week" | "month";
	date: string;
	from: string;
	to: string;
	show: Show[];
	path: string;
	errors: string[];
}

export function parseOptions(source: string): BlockOptions {
	const o: BlockOptions = { range: "day", date: "", from: "", to: "", show: [...SHOW], path: "", errors: [] };
	for (const raw of source.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith("#") || line.startsWith("//")) continue;
		const m = /^([\w-]+)\s*:\s*(.*)$/.exec(line);
		if (!m) {
			o.errors.push(`Not an option: ${line}`);
			continue;
		}
		const k = m[1].toLowerCase(), v = m[2].trim();
		if (k === "range") {
			if (v === "day" || v === "week" || v === "month") o.range = v;
			else o.errors.push(`range is day, week or month`);
		} else if (k === "date" || k === "from" || k === "to") {
			if (v === "today" || v === "yesterday" || v === "tomorrow" || isYmd(v)) o[k] = v;
			else o.errors.push(`${k} is a date like 2026-12-19`);
		} else if (k === "show") {
			const parts = v.split(/[\s,]+/).filter(Boolean).map((x) => x.toLowerCase());
			const bad = parts.filter((x) => !(SHOW as readonly string[]).includes(x));
			if (bad.length) o.errors.push(`show takes ${SHOW.join(", ")}`);
			o.show = parts.filter((x): x is Show => (SHOW as readonly string[]).includes(x));
		} else if (k === "path") o.path = cleanPath(v);
		else o.errors.push(`Unknown option: ${k}`);
	}
	return o;
}

/** Keeps only entries under a path and works the numbers out again. */
export function underPath(day: Day, path: string): Day {
	if (!path) return day;
	const entries = day.entries.filter((e) => isUnder(e.shown, path));
	const rolled = new Map<string, number>();
	let total = 0, good = 0, rated = 0, sum = 0;
	for (const e of entries) {
		total += e.min;
		if (e.rating !== null) {
			rated += e.min;
			sum += e.rating * e.min;
			if (e.rating >= 4) good += e.min;
		}
		for (const a of ancestors(e.shown)) rolled.set(a.toLowerCase(), (rolled.get(a.toLowerCase()) ?? 0) + e.min);
	}
	return { ...day, entries, total, good, rated, rating: rated ? Math.round((sum / rated) * 10) / 10 : null, rolled, gaps: [], untracked: 0, spill: day.spill.filter((e) => isUnder(e.shown, path)) };
}

function longDate(date: string): string {
	const d = parseYmd(date);
	return d ? d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }) : date;
}

function shortDate(date: string): string {
	const d = parseYmd(date);
	return d ? d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) : date;
}

export class HoursBlock extends MarkdownRenderChild {
	private o: BlockOptions;
	private timer = 0;
	private includesToday = true;
	private part = new Component();

	constructor(
		el: HTMLElement,
		private plugin: HoursPlugin,
		source: string,
		private sourcePath: string,
	) {
		super(el);
		this.o = parseOptions(source);
	}

	onload() {
		this.containerEl.addClass("hours-block");
		this.registerEvent(this.plugin.events.on("change", () => this.soon()));
		this.registerEvent(this.plugin.events.on("minute", () => this.includesToday && this.soon()));
		this.register(() => window.clearTimeout(this.timer));
		void this.draw();
	}

	private soon() {
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.draw(), 150);
	}

	private anchor(): string {
		const store = this.plugin.store;
		const today = store.nowPoint().date;
		const rel = (v: string) => (v === "today" ? today : v === "yesterday" ? addDays(today, -1) : v === "tomorrow" ? addDays(today, 1) : v);
		if (this.o.date) return rel(this.o.date);
		return store.dateOf(this.sourcePath) ?? today;
	}

	private span(): [string, string] {
		const store = this.plugin.store;
		const today = store.nowPoint().date;
		const rel = (v: string) => (v === "today" ? today : v === "yesterday" ? addDays(today, -1) : v === "tomorrow" ? addDays(today, 1) : v);
		const a = this.anchor();
		let from = a, to = a;
		if (this.o.range === "week") {
			from = weekStartOf(a, this.plugin.prefs.weekStart);
			to = addDays(from, 6);
		} else if (this.o.range === "month") {
			from = monthStartOf(a);
			to = monthEndOf(a);
		}
		if (this.o.from) from = rel(this.o.from);
		if (this.o.to) to = rel(this.o.to);
		if (to < from) [from, to] = [to, from];
		// Keep a block from reading years by mistake.
		if (daysBetween(from, to) > 366) to = addDays(from, 366);
		return [from, to];
	}

	async draw() {
		const el = this.containerEl;
		const [from, to] = this.span();
		const today = this.plugin.store.nowPoint().date;
		this.includesToday = from <= today && today <= to;
		let days: Day[];
		try {
			days = (await this.plugin.store.days(from, to)).map((d) => underPath(d, this.o.path));
		} catch (e) {
			el.empty();
			el.createDiv({ cls: "hours-bad", text: `Could not read: ${e instanceof Error ? e.message : String(e)}` });
			return;
		}
		el.empty();
		// Rendered notes belong to this draw only; the next draw lets them go.
		this.removeChild(this.part);
		this.part = this.addChild(new Component());
		const store = this.plugin.store;
		const rows = store.rowMap();
		const scale = store.shared.rating;
		const show = new Set(this.o.show);
		for (const err of this.o.errors) el.createDiv({ cls: "hours-bad", text: err });
		const sum = sumDays(days);
		const single = days.length === 1;
		const head = el.createDiv({ cls: "hours-block-head" });
		head.createSpan({ cls: "hours-strong", text: single ? longDate(from) : `${shortDate(from)} – ${shortDate(to)}` });
		if (this.o.path) head.createSpan({ cls: "hours-muted", text: ` · ${this.o.path}` });
		head.createSpan({ cls: "hours-muted", text: ` · ${duration(sum.total)}` });
		if (!sum.total && !days.some((d) => d.entries.length)) {
			el.createDiv({ cls: "hours-empty", text: single ? "Nothing tracked this day." : "Nothing tracked in these days." });
			return;
		}
		if (show.has("bar")) {
			if (single) dayBar(el, days[0], { rows, onEntry: (e) => editEntry(this.plugin, e), onGap: this.o.path ? undefined : (g) => fillGap(this.plugin, days[0].date, g) });
			else {
				const box = el.createDiv({ cls: "hours-bars" });
				for (const d of days) {
					const r = box.createDiv({ cls: "hours-bars-row" });
					r.createSpan({ cls: "hours-bars-date", text: shortDate(d.date) });
					dayBar(r, d, { rows, ticks: false, onEntry: (e) => editEntry(this.plugin, e) });
					r.createSpan({ cls: "hours-bars-total", text: d.total ? duration(d.total) : "" });
				}
			}
		}
		if (show.has("totals")) totalsTree(el, sum.rolled, sum.names, { rows, ratings: sum.ratings, scale, under: this.o.path });
		if (show.has("worth") && scale !== "off") worthLine(el, sum.good, sum.total, sum.rating, scale);
		if (show.has("list")) {
			const list = el.createDiv({ cls: "hours-entries" });
			const md = { component: this.part, sourcePath: this.sourcePath };
			for (const d of [...days].reverse()) {
				if (!d.entries.length) continue;
				if (!single) list.createDiv({ cls: "hours-day-title", text: `${longDate(d.date)} · ${duration(d.total)}` });
				const items = [...d.entries.map((e) => ({ at: e.start, e })), ...(this.o.path ? [] : d.gaps.filter((g) => g.end - g.start >= 5).map((g) => ({ at: g.start, g })))].sort((a, b) => a.at - b.at);
				for (const it of items) {
					if ("e" in it) entryRow(list, it.e, this.plugin, { rate: true, markdown: md });
					else gapRow(list, d.date, it.g, this.plugin);
				}
			}
		}
	}
}
