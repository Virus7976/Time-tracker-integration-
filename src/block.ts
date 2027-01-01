/**
 * The ```hours``` code block. Empty, it shows the day of the note it is in (or today): the bar, totals by
 * path, worth-it time and the entries. Options are in core/blockOptions.ts.
 */
import { Component, MarkdownRenderChild } from "obsidian";
import { blockFilter, parseOptions, type BlockOptions } from "./core/blockOptions";
import { sumDays, type Day } from "./core/day";
import { goalsProgress, goalWords, goalFor } from "./core/goals";
import { pathYear } from "./core/year";
import { heatmap } from "./heat";
import { tagMinutes } from "./core/summary";
import { startMinute } from "./core/dayStart";
import { addDays, daysBetween, duration, monthEndOf, monthStartOf, parseYmd, weekStartOf } from "./core/time";
import { colourDot, tagColour } from "./colours";
import { dayBar, dot, paintPath, pathText, totalsTree, worthLine } from "./render";
import { editEntry, entryRow, fillGap, gapRow } from "./rows";
import type HoursPlugin from "./main";

export { parseOptions };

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
		const today = store.today();
		const rel = (v: string) => (v === "today" ? today : v === "yesterday" ? addDays(today, -1) : v === "tomorrow" ? addDays(today, 1) : v);
		if (this.o.date) return rel(this.o.date);
		return store.dateOf(this.sourcePath) ?? today;
	}

	private span(): [string, string] {
		const store = this.plugin.store;
		const today = store.today();
		const rel = (v: string) => (v === "today" ? today : v === "yesterday" ? addDays(today, -1) : v === "tomorrow" ? addDays(today, 1) : v);
		const a = this.anchor();
		let from = a, to = a;
		if (this.o.days) from = addDays(a, 1 - this.o.days);
		else if (this.o.range === "week") {
			from = weekStartOf(a, this.plugin.weekStart());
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
		const today = this.plugin.store.today();
		this.includesToday = from <= today && today <= to;
		let days: Day[];
		try {
			days = (await this.plugin.store.days(from, to)).map((d) => blockFilter(d, this.o, today));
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
		if (this.o.tag) head.createSpan({ cls: "hours-muted", text: ` · #${this.o.tag}` });
		if (this.o.search) head.createSpan({ cls: "hours-muted", text: ` · "${this.o.search}"` });
		head.createSpan({ cls: "hours-muted", text: ` · ${duration(sum.total)}` });
		if (!sum.total && !days.some((d) => d.entries.length) && !show.has("year")) {
			el.createDiv({ cls: "hours-empty", text: single ? "Nothing tracked this day." : "Nothing tracked in these days." });
			return;
		}
		if (show.has("bar")) {
			const filtered = !!(this.o.path || this.o.tag || this.o.search);
			const now = this.plugin.store.nowPoint();
			if (single)
				dayBar(el, days[0], {
					rows,
					onEntry: (e) => editEntry(this.plugin, e),
					onGap: filtered ? undefined : (g) => fillGap(this.plugin, days[0].date, g),
					// Dragging needs every neighbour on the bar: not with a filter on.
					onDrag: filtered ? undefined : (e, edge, m, partner) => void this.plugin.dragEdge(e, edge, m, partner),
					nowMin: now.date === days[0].date ? now.minute : undefined,
					origin: startMinute(this.plugin.store.shared.dayStarts),
				});
			else {
				const box = el.createDiv({ cls: "hours-bars" });
				for (const d of days) {
					const r = box.createDiv({ cls: "hours-bars-row" });
					r.createSpan({ cls: "hours-bars-date", text: shortDate(d.date) });
					dayBar(r, d, { rows, ticks: false, onEntry: (e) => editEntry(this.plugin, e), origin: startMinute(this.plugin.store.shared.dayStarts) });
					r.createSpan({ cls: "hours-bars-total", text: d.total ? duration(d.total) : "" });
				}
			}
		}
		if (show.has("totals")) totalsTree(el, sum.rolled, sum.names, { rows, ratings: sum.ratings, scale, under: this.o.path });
		if (show.has("tags")) this.drawTags(el, days);
		if (show.has("goals")) this.drawGoals(el, days, to);
		if (show.has("year")) await this.drawYear(el, to);
		if (show.has("worth") && scale !== "off") worthLine(el, sum.good, sum.total, sum.rating, scale);
		if (show.has("list")) {
			const list = el.createDiv({ cls: "hours-entries" });
			const md = { component: this.part, sourcePath: this.sourcePath };
			for (const d of [...days].reverse()) {
				if (!d.entries.length) continue;
				if (!single) list.createDiv({ cls: "hours-day-title", text: `${longDate(d.date)} · ${duration(d.total)}` });
				const items = [...d.entries.map((e) => ({ at: e.start, e })), ...(this.o.path || this.o.tag || this.o.search ? [] : d.gaps.filter((g) => g.end - g.start >= 5).map((g) => ({ at: g.start, g })))].sort((a, b) => a.at - b.at);
				for (const it of items) {
					if ("e" in it) entryRow(list, it.e, this.plugin, { markdown: md });
					else gapRow(list, d.date, it.g, this.plugin);
				}
			}
		}
	}

	/**
	 * The year of the block's last day, a cell a day: the block's path (filled to its daily goal when it has one)
	 * or everything tracked. Its tag filter counts too.
	 */
	private async drawYear(el: HTMLElement, last: string) {
		const store = this.plugin.store;
		const today = store.today();
		const y = last.slice(0, 4);
		const end = `${y}-12-31` < today ? `${y}-12-31` : today;
		const days = (await store.days(`${y}-01-01`, end).catch(() => [] as Day[])).map((d) => blockFilter(d, this.o, today));
		const found = this.o.path ? goalFor(this.o.path, store.rowMap()) : null;
		// Only the path's own goal: a parent's goal measured on one child would never look reached.
		const goal = found && found.path.toLowerCase() === this.o.path.toLowerCase() && found.goal.per === "day" && found.goal.atLeast ? found.goal.minutes : null;
		const py = pathYear(days, +y, today, this.o.path, goal);
		heatmap(el, py, {
			path: this.o.path,
			title: this.o.path || (this.o.tag ? `#${this.o.tag}` : this.o.search ? `"${this.o.search}"` : "Everything tracked"),
			rows: store.rowMap(),
			weekStart: this.plugin.weekStart(),
			onDay: (date) => void this.plugin.openDayNote(date),
		});
	}

	/** Time per tag in these days, most first. */
	private drawTags(el: HTMLElement, days: Day[]) {
		const list = tagMinutes(days);
		if (!list.length) return;
		const box = el.createDiv({ cls: "hours-block-tags" });
		for (const t of list) {
			const row = box.createDiv({ cls: "hours-block-tag" });
			colourDot(row, tagColour(this.plugin, t.tag));
			row.createSpan({ cls: "hours-tag-name", text: `#${t.tag}` });
			row.createSpan({ cls: "hours-muted", text: duration(t.min) });
		}
	}

	/**
	 * The goals of the paths table, measured on the block's last day: day goals that day, week and month
	 * goals over the part of their span the block shows.
	 */
	private drawGoals(el: HTMLElement, days: Day[], last: string) {
		const rows = this.plugin.store.rowMap();
		const day = days.find((d) => d.date === last) ?? days[days.length - 1];
		if (!day) return;
		const wk = weekStartOf(last, this.plugin.weekStart()), mo = monthStartOf(last);
		const list = goalsProgress(rows, day, days.filter((d) => d.date >= wk), days.filter((d) => d.date >= mo), { off: this.plugin.isDayOff, weekStart: this.plugin.weekStart() });
		if (!list.length) return;
		const box = el.createDiv({ cls: "hours-block-goals" });
		for (const g of list) {
			const row = box.createDiv({ cls: "hours-goal-row" + (g.over ? " is-over" : g.reached ? " is-reached" : "") });
			const top = row.createDiv({ cls: "hours-goal-line" });
			dot(top, g.path, rows);
			pathText(top, g.path);
			top.createSpan({ cls: "hours-muted", text: ` ${duration(g.done)} of ${goalWords(g.goal)}` });
			const fill = row.createDiv({ cls: "hours-goal-meter" }).createDiv({ cls: "hours-goal-fill" });
			fill.setCssStyles({ width: `${Math.round(g.fill * 100)}%` });
			paintPath(fill, g.path, rows);
		}
	}
}
