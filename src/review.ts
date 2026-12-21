/**
 * Review: read your time back like a diary. Day, week or month; search across everything; how much was
 * worth it; where it went; what was not tracked.
 *
 * Built from Obsidian's own parts so it looks like it shipped with it: the top is a Bases view's (toolbar
 * of text-icon-buttons, a views menu, a result count, a borderless search row); days are core Search's
 * file groups (folding tree rows, a flair at the end); the list keeps to the note width when "Readable
 * line length" is on.
 */
import { Component, ItemView, Menu, setIcon, setTooltip, type WorkspaceLeaf } from "obsidian";
import { buildDays, newestFirst, sumDays, type Day, type DayEntry } from "./core/day";
import type { DocEntry } from "./core/doc";
import { segments } from "./core/paths";
import { addDays, duration, monthEndOf, monthStartOf, parseYmd, weekStartOf } from "./core/time";
import { dot, ratingMark, totalsTree, worthLine } from "./render";
import { clickable, entryTableRow, gapTableRow, onMenu, rowKeys, tableCell } from "./rows";
import { tagsOf } from "./core/tags";
import { colourDot, tagColour } from "./colours";
import { tagMenu } from "./tags";
import type HoursPlugin from "./main";

export const REVIEW_VIEW = "hours-review";

type Range = "day" | "week" | "month";
type Tab = "diary" | "worth" | "where" | "gaps";

const TABS: [Tab, string, string][] = [
	["diary", "Diary", "notebook-text"],
	["worth", "Worth it", "smile"],
	["where", "Where it went", "pie-chart"],
	["gaps", "Gaps", "circle-dashed"],
];
const RANGES: [Range, string, string][] = [
	["day", "Day", "calendar"],
	["week", "Week", "calendar-range"],
	["month", "Month", "calendar-days"],
];

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "march", "mar 2026", "March 2025" → the first day of that month (the latest one not in the future). */
export function monthFromQuery(q: string, today: string): string | null {
	const m = /^([a-z]+)\.?(?:\s+(\d{4}))?$/i.exec(q.trim());
	if (!m || m[1].length < 3) return null;
	const i = MONTHS.findIndex((x) => x.startsWith(m[1].toLowerCase()));
	if (i < 0) return null;
	let y = m[2] ? +m[2] : +today.slice(0, 4);
	if (!m[2] && i + 1 > +today.slice(5, 7)) y--;
	return `${y}-${String(i + 1).padStart(2, "0")}-01`;
}

/** 14 – 20 Dec 2026, or 28 Dec 2026 – 3 Jan 2027 across years. */
function weekText(from: string, to: string): string {
	const a = parseYmd(from), b = parseYmd(to);
	if (!a || !b) return `${from} – ${to}`;
	const end = b.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
	if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) return `${a.getDate()} – ${end}`;
	const sameYear = a.getFullYear() === b.getFullYear();
	return `${a.toLocaleDateString(undefined, sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" })} – ${end}`;
}

function longDate(date: string): string {
	const d = parseYmd(date);
	return d ? d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : date;
}

/** A Bases toolbar button: icon, label, and the up-down chevrons when it opens a menu. */
function toolbarButton(parent: HTMLElement, cls: string, o: { icon: string; label: string; menu?: boolean; tip?: string }, go: (el: HTMLElement) => void): { el: HTMLElement; icon: HTMLElement; label: HTMLElement } {
	const item = parent.createDiv({ cls: `bases-toolbar-item ${cls}` });
	const el = item.createDiv({ cls: "text-icon-button tappable", attr: { tabindex: "0", role: "button" } });
	const ic = el.createSpan({ cls: "text-button-icon" });
	setIcon(ic, o.icon);
	const label = el.createSpan({ cls: "text-button-label", text: o.label });
	if (o.menu) {
		el.setAttr("aria-haspopup", "menu");
		setIcon(el.createSpan({ cls: "text-button-icon mod-aux" }), "chevrons-up-down");
	}
	if (o.tip) setTooltip(el, o.tip);
	el.addEventListener("click", () => go(el));
	el.addEventListener("keydown", (ev) => {
		if (ev.key === "Enter" || ev.key === " ") {
			ev.preventDefault();
			go(el);
		}
	});
	return { el, icon: ic, label };
}

/** A menu under a toolbar button, the way Bases opens its views menu. */
function menuUnder(el: HTMLElement, m: Menu): void {
	const r = el.getBoundingClientRect();
	el.addClass("has-active-menu");
	m.onHide(() => el.removeClass("has-active-menu"));
	m.showAtPosition({ x: r.left, y: r.bottom + 4 });
}

export class ReviewView extends ItemView {
	private range: Range = "week";
	private tab: Tab = "diary";
	private anchor = "";
	private query = "";
	private scroller!: HTMLElement;
	private body!: HTMLElement;
	private tabBtn!: { el: HTMLElement; icon: HTMLElement; label: HTMLElement };
	private dateBtn!: { el: HTMLElement; icon: HTMLElement; label: HTMLElement };
	private countEl!: HTMLElement;
	private searchCount!: HTMLElement;
	private part = new Component();
	private searchTimer = 0;
	private drawGen = 0;
	private searchInput!: HTMLInputElement;
	/** Days and sections folded shut. */
	private collapsed = new Set<string>();

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: HoursPlugin,
	) {
		super(leaf);
	}

	getViewType() {
		return REVIEW_VIEW;
	}
	getDisplayText() {
		return "Review";
	}
	getIcon() {
		return "calendar-range";
	}

	async onOpen() {
		this.anchor = this.plugin.store.nowPoint().date;
		const root = this.contentEl;
		root.empty();
		root.addClass("hours-review");

		// The top of a Bases view: views menu and count on the left, the time on the right.
		const bar = root.createDiv({ cls: "bases-header hours-review-header" }).createDiv({ cls: "bases-toolbar" });
		this.tabBtn = toolbarButton(bar, "bases-toolbar-views-menu", { icon: "notebook-text", label: "Diary", menu: true }, (el) => {
			const m = new Menu();
			for (const [t, label, ic] of TABS)
				m.addItem((i) =>
					i
						.setTitle(label)
						.setIcon(ic)
						.setChecked(t === this.tab)
						.onClick(() => {
							this.tab = t;
							void this.draw();
						}),
				);
			menuUnder(el, m);
		});
		const count = bar.createDiv({ cls: "bases-toolbar-item bases-toolbar-result-count hours-review-count" });
		this.countEl = count.createSpan({ cls: "text-button-label" });
		const nav = bar.createDiv({ cls: "bases-toolbar-item hours-review-nav" });
		const prev = nav.createDiv({ cls: "clickable-icon", attr: { "aria-label": "Earlier", role: "button", tabindex: "0" } });
		setIcon(prev, "chevron-left");
		this.dateBtn = toolbarButton(nav, "hours-review-date", { icon: "calendar-range", label: "", menu: true }, (el) => {
			const m = new Menu();
			for (const [r, label, ic] of RANGES)
				m.addItem((i) =>
					i
						.setTitle(label)
						.setIcon(ic)
						.setChecked(r === this.range)
						.onClick(() => {
							this.range = r;
							void this.draw();
						}),
				);
			m.addSeparator();
			m.addItem((i) => i.setTitle("Today").setIcon("calendar-check").onClick(() => this.goToday()));
			menuUnder(el, m);
		});
		const next = nav.createDiv({ cls: "clickable-icon", attr: { "aria-label": "Later", role: "button", tabindex: "0" } });
		setIcon(next, "chevron-right");
		for (const [b, step] of [[prev, -1], [next, 1]] as [HTMLElement, number][]) {
			b.addEventListener("click", () => this.move(step));
			b.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					this.move(step);
				}
			});
		}
		toolbarButton(bar, "hours-review-today", { icon: "calendar-check", label: "Today", tip: "Go to today" }, () => this.goToday());

		// Bases' search row: no box of its own, a count at the end.
		const search = root.createDiv({ cls: "bases-search-row hours-review-search" }).createDiv({ cls: "search-input-container document-search-input" });
		this.searchInput = search.createEl("input", { attr: { type: "search", placeholder: "Search notes and paths, or type a month", "aria-label": "Search", enterkeyhint: "search", spellcheck: "false" } });
		const clear = search.createDiv({ cls: "search-input-clear-button", attr: { "aria-label": "Clear search" } });
		this.searchCount = search.createDiv({ cls: "document-search-count" });
		clear.addEventListener("click", () => {
			this.searchInput.value = "";
			this.setQuery("");
		});
		this.searchInput.addEventListener("input", () => {
			window.clearTimeout(this.searchTimer);
			this.searchTimer = window.setTimeout(() => this.setQuery(this.searchInput.value), 250);
		});
		this.searchInput.addEventListener("keydown", (ev) => {
			if (ev.key === "Escape" && this.searchInput.value) {
				ev.preventDefault();
				this.searchInput.value = "";
				this.setQuery("");
			}
		});

		// What a Bases table view renders under its toolbar: the scrolling .bases-view.
		this.scroller = root.createDiv({ cls: "bases-view hours-review-body", attr: { "data-view-type": "table" } });
		this.body = this.scroller.createDiv({ cls: "hours-review-inner" });
		this.scroller.addEventListener("keydown", (ev) => rowKeys(this.scroller, ev));
		this.addChild(this.part);
		this.registerEvent(this.plugin.events.on("change", () => void this.draw()));
		this.register(() => window.clearTimeout(this.searchTimer));
		await this.draw();
	}

	private goToday() {
		this.anchor = this.plugin.store.nowPoint().date;
		void this.draw();
	}

	private setQuery(q: string) {
		const month = monthFromQuery(q, this.plugin.store.nowPoint().date);
		if (month) {
			// "march" opens March.
			this.range = "month";
			this.anchor = month;
			this.query = "";
			this.searchInput.value = "";
		} else this.query = q.trim();
		void this.draw();
	}

	private move(step: number) {
		const a = this.anchor;
		if (this.range === "day") this.anchor = addDays(a, step);
		else if (this.range === "week") this.anchor = addDays(a, 7 * step);
		else {
			const d = parseYmd(monthStartOf(a))!;
			d.setMonth(d.getMonth() + step);
			this.anchor = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
		}
		void this.draw();
	}

	private span(): [string, string] {
		const a = this.anchor;
		if (this.range === "day") return [a, a];
		if (this.range === "week") {
			const s = weekStartOf(a, this.plugin.prefs.weekStart);
			return [s, addDays(s, 6)];
		}
		return [monthStartOf(a), monthEndOf(a)];
	}

	/** Every day with entries in the whole vault (for search). */
	private async allDays(): Promise<Day[]> {
		const store = this.plugin.store;
		const files = await store.allEntries(store.shared.storage);
		const entries: DocEntry[] = files.flatMap((f) => f.entries);
		entries.push(...(await store.waitingEntries()));
		const dates = [...new Set(entries.map((e) => e.date))].sort();
		return buildDays(dates, { entries, aliases: store.aliases, now: store.nowPoint() });
	}

	/** Obsidian's "Readable line length" setting: the list keeps to the note width, like a note. */
	private readable(): boolean {
		const vault = this.app.vault as unknown as { getConfig?: (key: string) => unknown };
		return vault.getConfig?.("readableLineLength") !== false;
	}

	async draw() {
		const gen = ++this.drawGen;
		const [tab, tabLabel, tabIcon] = TABS.find(([t]) => t === this.tab)!;
		this.tabBtn.label.setText(tabLabel);
		setIcon(this.tabBtn.icon, tabIcon);
		this.tabBtn.el.setAttr("aria-label", `View: ${tabLabel}`);
		const [from, to] = this.span();
		const searching = this.query.length > 0;
		const when = searching ? "All time" : this.range === "day" ? longDate(from) : this.range === "week" ? weekText(from, to) : parseYmd(from)!.toLocaleDateString(undefined, { month: "long", year: "numeric" });
		this.dateBtn.label.setText(when);
		setIcon(this.dateBtn.icon, RANGES.find(([r]) => r === this.range)![2]);
		this.dateBtn.el.setAttr("aria-label", `${when} (${this.range}). Pick day, week or month`);
		// Tables use the pane's full width, as Bases does; the Where it went tree keeps to the note width.
		this.body.toggleClass("is-readable-line-width", this.tab === "where" && this.readable());
		this.scroller.toggleClass("is-grouped", this.tab === "diary" || this.tab === "gaps");
		let days: Day[];
		try {
			days = searching ? await this.allDays() : await this.plugin.store.days(from, to);
		} catch (e) {
			this.body.empty();
			this.body.createDiv({ cls: "hours-bad", text: `Could not read: ${e instanceof Error ? e.message : String(e)}` });
			return;
		}
		if (gen !== this.drawGen) return;
		const words = this.query.toLowerCase().split(/\s+/).filter(Boolean);
		if (searching)
			days = days
				.map((d) => ({ ...d, entries: d.entries.filter((e) => words.every((w) => `${e.shown} ${e.path} ${e.note}`.toLowerCase().includes(w))) }))
				.filter((d) => d.entries.length);
		this.body.empty();
		this.removeChild(this.part);
		this.part = this.addChild(new Component());
		this.countEl.setText("");
		this.searchCount.setText("");
		if (tab === "diary") this.diary(days, words);
		else if (tab === "worth") this.worth(days);
		else if (tab === "where") this.where(days);
		else this.gaps(days);
	}

	private empty(text: string) {
		this.body.createDiv({ cls: "search-empty-state hours-empty", text });
	}

	/** A Bases table header row: the column names with their icons. Sticks to the top as it scrolls. */
	private table(cols: string, heads: [string, string, string][]): HTMLElement {
		const wrap = this.body.createDiv({ cls: `hours-table hours-cols-${cols}` });
		const tr = wrap.createDiv({ cls: "bases-thead" }).createDiv({ cls: "bases-tr" });
		for (const [key, name, ic] of heads) {
			const label = tr.createDiv({ cls: "bases-td", attr: { "data-property": `hours.${key}` } }).createDiv({ cls: "bases-table-header" }).createDiv({ cls: "bases-table-header-label" });
			setIcon(label.createDiv({ cls: "bases-table-header-icon" }), ic);
			label.createDiv({ cls: "bases-table-header-name", text: name });
		}
		return wrap.createDiv({ cls: "bases-table-container" });
	}

	/**
	 * A group of a Bases table: the heading (value, then our count: a day's total and rating), the rows
	 * under it. Folds like Bases; it is also a tree item, so arrow keys and Sidebar Jump fold it too.
	 */
	private group(container: HTMLElement, key: string, value: string, count: string): HTMLElement {
		const shut = this.collapsed.has(key);
		const item = container.createDiv({ cls: "bases-table tree-item hours-section" + (shut ? " is-collapsed" : "") });
		const head = item.createDiv({ cls: "bases-group-heading mod-collapsible tree-item-self hours-section-title", attr: { role: "button", tabindex: "0", "aria-expanded": String(!shut), "data-hours-focus": `section-${key}` } });
		head.createDiv({ cls: "bases-group-value", text: value });
		if (count) head.createDiv({ cls: "bases-group-property hours-group-count", text: count });
		const arrow = head.createDiv({ cls: "collapse-indicator collapse-icon" + (shut ? " is-collapsed" : "") });
		setIcon(arrow, "chevron-right");
		const body = item.createDiv({ cls: "bases-tbody tree-item-children" });
		body.toggle(!shut);
		const flip = () => {
			const nowShut = !this.collapsed.has(key);
			if (nowShut) this.collapsed.add(key);
			else this.collapsed.delete(key);
			item.toggleClass("is-collapsed", nowShut);
			arrow.toggleClass("is-collapsed", nowShut);
			head.setAttr("aria-expanded", String(!nowShut));
			body.toggle(!nowShut);
		};
		head.addEventListener("click", flip);
		head.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" || ev.key === " ") {
				ev.preventDefault();
				flip();
			}
		});
		return body;
	}

	private dayFlair(d: Day): string {
		const parts = [duration(d.total)];
		if (d.rating !== null && this.plugin.store.shared.rating !== "off") parts.push(`★${d.rating.toFixed(1)}`);
		return parts.join(" · ");
	}

	private diary(days: Day[], words: string[]) {
		const shown = [...days].reverse().filter((d) => d.entries.length);
		const n = shown.reduce((k, d) => k + d.entries.length, 0);
		const total = shown.reduce((k, d) => k + d.total, 0);
		this.countEl.setText(words.length ? `${n} ${n === 1 ? "entry" : "entries"} on ${shown.length} ${shown.length === 1 ? "day" : "days"}` : n ? `${n} ${n === 1 ? "entry" : "entries"} · ${duration(total)}` : "");
		if (words.length) this.searchCount.setText(n ? `${n} ${n === 1 ? "result" : "results"}` : "No results");
		if (!shown.length) {
			this.empty(words.length ? "No entries match." : "Nothing tracked in this time.");
			return;
		}
		const table = this.table("diary", [
			["time", "Time", "clock"],
			["path", "Path", "folder-tree"],
			["note", "Note", "text"],
			["rating", "How it went", "smile"],
			["min", "Duration", "timer"],
		]);
		const md = { component: this.part, sourcePath: "" };
		for (const d of shown.slice(0, 200)) {
			const rows = this.group(table, `day-${d.date}`, longDate(d.date), words.length ? `${d.entries.length}` : this.dayFlair(d));
			for (const e of newestFirst(d.entries) as DayEntry[]) entryTableRow(rows, e, this.plugin, { markdown: md, mark: words });
		}
	}

	private worth(days: Day[]) {
		const s = sumDays(days);
		const scale = this.plugin.store.shared.rating;
		if (scale === "off") {
			this.empty("Ratings are off in Settings → Hours.");
			return;
		}
		if (!s.total) {
			this.empty("Nothing tracked in this time.");
			return;
		}
		this.countEl.setText(`${duration(s.rated)} of ${duration(s.total)} rated`);
		worthLine(this.body, s.good, s.total, s.rating, scale);
		// Per day: Good time against tracked time. A day opens on its own.
		const shown = [...days].reverse().filter((d) => d.total);
		if (shown.length > 1) {
			const rows = this.group(this.table("days", [
				["day", "Day", "calendar"],
				["meter", "Worth it", "smile"],
				["good", "Good", "check"],
				["min", "Tracked", "timer"],
			]), "worth-days", "Each day", "");
			for (const d of shown) {
				const tr = rows.createDiv({ cls: "bases-tr tree-item-self hours-tr", attr: { "data-hours-focus": `worth-${d.date}` } });
				tableCell(tr, "day").setText(parseYmd(d.date)!.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }));
				const m = tableCell(tr, "meter").createDiv({ cls: "hours-meter" });
				m.createDiv({ cls: "hours-meter-fill is-good" }).setCssStyles({ width: `${Math.round((d.good / d.total) * 100)}%` });
				tableCell(tr, "good").setText(duration(d.good));
				tableCell(tr, "min").setText(duration(d.total));
				clickable(tr, `Open ${longDate(d.date)}`, () => {
					this.range = "day";
					this.anchor = d.date;
					void this.draw();
				});
			}
		}
		// Average rating per top path.
		const tops = [...s.ratings.entries()].filter(([k]) => !k.includes("/")).sort((a, b) => (s.rolled.get(b[0]) ?? 0) - (s.rolled.get(a[0]) ?? 0));
		if (tops.length) {
			const rows = this.group(this.table("paths", [
				["path", "Path", "folder-tree"],
				["rating", "How it went", "smile"],
				["stars", "Rating", "star"],
				["min", "Time", "timer"],
			]), "worth-paths", "Rating by path", "");
			const map = this.plugin.store.rowMap();
			for (const [k, r] of tops) {
				const name = s.names.get(k) ?? k;
				const tr = rows.createDiv({ cls: "bases-tr hours-tr" });
				const path = tableCell(tr, "path");
				dot(path, name, map);
				path.createSpan({ text: segments(name)[0] });
				const avg = Math.round((r.sum / r.min) * 10) / 10;
				ratingMark(tableCell(tr, "rating"), Math.round(avg), scale);
				tableCell(tr, "stars").setText(`★${avg.toFixed(1)}`);
				tableCell(tr, "min").setText(duration(s.rolled.get(k) ?? 0));
			}
		}
	}

	private where(days: Day[]) {
		const s = sumDays(days);
		this.countEl.setText(`${duration(s.total)} tracked`);
		totalsTree(this.body, s.rolled, s.names, { rows: this.plugin.store.rowMap(), ratings: s.ratings, scale: this.plugin.store.shared.rating, open: 1 });
		this.tagTotals(days);
	}

	/** Time per tag, most first, with how it went. A row opens the diary searched for that tag. */
	private tagTotals(days: Day[]) {
		const per = new Map<string, { tag: string; min: number; sum: number; rated: number }>();
		for (const d of days)
			for (const e of d.entries)
				for (const t of tagsOf(e.note)) {
					const k = t.toLowerCase();
					const c = per.get(k) ?? { tag: t, min: 0, sum: 0, rated: 0 };
					c.min += e.min;
					if (e.rating !== null) {
						c.sum += e.rating * e.min;
						c.rated += e.min;
					}
					per.set(k, c);
				}
		if (!per.size) return;
		const scale = this.plugin.store.shared.rating;
		const rows = this.group(this.table("paths", [
			["tag", "Tag", "tag"],
			["rating", "How it went", "smile"],
			["stars", "Rating", "star"],
			["min", "Time", "timer"],
		]), "where-tags", "Tags", String(per.size));
		for (const c of [...per.values()].sort((a, b) => b.min - a.min || a.tag.localeCompare(b.tag))) {
			const tr = rows.createDiv({ cls: "bases-tr tree-item-self hours-tr", attr: { "data-hours-focus": `tag-${c.tag.toLowerCase()}`, "data-hours-tag": c.tag } });
			const cell = tableCell(tr, "tag");
			colourDot(cell, tagColour(this.plugin, c.tag));
			cell.createSpan({ text: `#${c.tag}` });
			const avg = c.rated ? Math.round((c.sum / c.rated) * 10) / 10 : null;
			if (avg !== null && scale !== "off") {
				ratingMark(tableCell(tr, "rating"), Math.round(avg), scale);
				tableCell(tr, "stars").setText(`★${avg.toFixed(1)}`);
			} else {
				tableCell(tr, "rating");
				tableCell(tr, "stars");
			}
			tableCell(tr, "min").setText(duration(c.min));
			clickable(tr, `Show entries with #${c.tag}`, () => {
				this.tab = "diary";
				this.searchInput.value = `#${c.tag}`;
				this.setQuery(`#${c.tag}`);
			});
			onMenu(tr, (at) => tagMenu(this.plugin, c.tag, at, { back: tr }));
		}
	}

	private gaps(days: Day[]) {
		const s = sumDays(days);
		this.countEl.setText(`${duration(s.untracked)} not tracked`);
		const shown = [...days].reverse().filter((d) => d.gaps.length);
		if (!shown.length) {
			this.empty("No gaps.");
			return;
		}
		const table = this.table("gaps", [
			["time", "Time", "clock"],
			["gap", "Not tracked", "circle-dashed"],
			["fill", "", "plus"],
		]);
		for (const d of shown) {
			const rows = this.group(table, `day-${d.date}`, longDate(d.date), `${duration(d.untracked)} not tracked`);
			for (const g of [...d.gaps].reverse()) gapTableRow(rows, d.date, g, this.plugin);
		}
	}
}
