/**
 * Review: read your time back like a diary. Day, week or month; search across everything; how much was
 * worth it; where it went; what was not tracked.
 */
import { Component, ItemView, setIcon, type WorkspaceLeaf } from "obsidian";
import { buildDays, sumDays, type Day } from "./core/day";
import type { DocEntry } from "./core/doc";
import { segments } from "./core/paths";
import { addDays, duration, monthEndOf, monthStartOf, parseYmd, weekStartOf } from "./core/time";
import { dot, ratingMark, totalsTree, worthLine } from "./render";
import { entryRow, gapRow } from "./rows";
import type HoursPlugin from "./main";

export const REVIEW_VIEW = "hours-review";

type Range = "day" | "week" | "month";
type Tab = "diary" | "worth" | "where" | "gaps";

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

export class ReviewView extends ItemView {
	private range: Range = "week";
	private tab: Tab = "diary";
	private anchor = "";
	private query = "";
	private body!: HTMLElement;
	private label!: HTMLElement;
	private chips: Partial<Record<Range | Tab, HTMLElement>> = {};
	private part = new Component();
	private searchTimer = 0;
	private drawGen = 0;
	private searchInput!: HTMLInputElement;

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
		const bar = root.createDiv({ cls: "hours-review-bar" });
		const ranges = bar.createDiv({ cls: "hours-chips" });
		for (const [r, label] of [["day", "Day"], ["week", "Week"], ["month", "Month"]] as [Range, string][]) {
			const c = ranges.createEl("button", { cls: "hours-chip", text: label });
			c.addEventListener("click", () => {
				this.range = r;
				void this.draw();
			});
			this.chips[r] = c;
		}
		const nav = bar.createDiv({ cls: "hours-review-nav" });
		const prev = nav.createDiv({ cls: "clickable-icon", attr: { "aria-label": "Earlier", role: "button", tabindex: "0" } });
		setIcon(prev, "chevron-left");
		prev.addEventListener("click", () => this.move(-1));
		this.label = nav.createDiv({ cls: "hours-review-label" });
		const next = nav.createDiv({ cls: "clickable-icon", attr: { "aria-label": "Later", role: "button", tabindex: "0" } });
		setIcon(next, "chevron-right");
		next.addEventListener("click", () => this.move(1));
		const todayBtn = nav.createEl("button", { cls: "hours-chip", text: "Today" });
		todayBtn.addEventListener("click", () => {
			this.anchor = this.plugin.store.nowPoint().date;
			void this.draw();
		});

		const search = root.createDiv({ cls: "search-input-container hours-review-search" });
		this.searchInput = search.createEl("input", { attr: { type: "search", placeholder: "Search notes and paths, or type a month", "aria-label": "Search", enterkeyhint: "search", spellcheck: "false" } });
		const clear = search.createDiv({ cls: "search-input-clear-button", attr: { "aria-label": "Clear search" } });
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

		const tabs = root.createDiv({ cls: "hours-tabs" });
		for (const [t, label] of [["diary", "Diary"], ["worth", "Worth it"], ["where", "Where it went"], ["gaps", "Gaps"]] as [Tab, string][]) {
			const c = tabs.createEl("button", { cls: "hours-tab", text: label });
			c.addEventListener("click", () => {
				this.tab = t;
				void this.draw();
			});
			this.chips[t] = c;
		}
		this.body = root.createDiv({ cls: "hours-review-body" });
		this.addChild(this.part);
		this.registerEvent(this.plugin.events.on("change", () => void this.draw()));
		this.register(() => window.clearTimeout(this.searchTimer));
		await this.draw();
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

	async draw() {
		const gen = ++this.drawGen;
		for (const [k, el] of Object.entries(this.chips)) el?.toggleClass("is-active", k === this.range || k === this.tab);
		const [from, to] = this.span();
		const searching = this.query.length > 0;
		this.label.setText(searching ? "All time" : this.range === "day" ? longDate(from) : this.range === "week" ? weekText(from, to) : parseYmd(from)!.toLocaleDateString(undefined, { month: "long", year: "numeric" }));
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
		if (this.tab === "diary") this.diary(days, words);
		else if (this.tab === "worth") this.worth(days);
		else if (this.tab === "where") this.where(days);
		else this.gaps(days);
	}

	private dayHead(parent: HTMLElement, d: Day, extra = "") {
		const h = parent.createDiv({ cls: "hours-day-title" });
		h.createSpan({ cls: "hours-strong", text: longDate(d.date) });
		h.createSpan({ cls: "hours-muted", text: ` · ${duration(d.total)}${extra}` });
		if (d.rating !== null && this.plugin.store.shared.rating !== "off") h.createSpan({ cls: "hours-muted", text: ` · ★${d.rating.toFixed(1)}` });
	}

	private diary(days: Day[], words: string[]) {
		const shown = [...days].reverse().filter((d) => d.entries.length);
		if (!shown.length) {
			this.body.createDiv({ cls: "hours-empty", text: words.length ? "No entries match." : "Nothing tracked in this time." });
			return;
		}
		if (words.length) this.body.createDiv({ cls: "hours-muted hours-count", text: `${shown.reduce((n, d) => n + d.entries.length, 0)} entries on ${shown.length} days` });
		for (const d of shown.slice(0, 200)) {
			const sec = this.body.createDiv({ cls: "hours-day" });
			this.dayHead(sec, d);
			const list = sec.createDiv({ cls: "hours-entries" });
			for (const e of d.entries) entryRow(list, e, this.plugin, { markdown: { component: this.part, sourcePath: "" }, mark: words });
		}
	}

	private worth(days: Day[]) {
		const s = sumDays(days);
		const scale = this.plugin.store.shared.rating;
		if (scale === "off") {
			this.body.createDiv({ cls: "hours-empty", text: "Ratings are off in Settings → Hours." });
			return;
		}
		worthLine(this.body, s.good, s.total, s.rating, scale);
		if (s.total > 0) this.body.createDiv({ cls: "hours-muted hours-count", text: `${duration(s.rated)} of ${duration(s.total)} rated` });
		// Per day: Good time against tracked time.
		const per = this.body.createDiv({ cls: "hours-worth-days" });
		for (const d of [...days].reverse()) {
			if (!d.total) continue;
			const r = per.createDiv({ cls: "hours-worth-day" });
			r.createSpan({ cls: "hours-bars-date", text: parseYmd(d.date)!.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) });
			const m = r.createDiv({ cls: "hours-meter" });
			m.createDiv({ cls: "hours-meter-fill is-good" }).setCssStyles({ width: `${Math.round((d.good / d.total) * 100)}%` });
			r.createSpan({ cls: "hours-bars-total", text: `${duration(d.good)} / ${duration(d.total)}` });
		}
		// Average rating per top path.
		const tops = [...s.ratings.entries()].filter(([k]) => !k.includes("/")).sort((a, b) => (s.rolled.get(b[0]) ?? 0) - (s.rolled.get(a[0]) ?? 0));
		if (tops.length) {
			this.body.createDiv({ cls: "hours-section-title", text: "Rating by path" });
			const box = this.body.createDiv({ cls: "hours-rating-paths" });
			const rows = this.plugin.store.rowMap();
			for (const [k, r] of tops) {
				const name = s.names.get(k) ?? k;
				const row = box.createDiv({ cls: "hours-rating-path" });
				dot(row, name, rows);
				row.createSpan({ text: segments(name)[0] });
				const avg = Math.round((r.sum / r.min) * 10) / 10;
				ratingMark(row, Math.round(avg), scale);
				row.createSpan({ cls: "hours-muted", text: `★${avg.toFixed(1)} · ${duration(s.rolled.get(k) ?? 0)}` });
			}
		}
	}

	private where(days: Day[]) {
		const s = sumDays(days);
		this.body.createDiv({ cls: "hours-muted hours-count", text: `${duration(s.total)} tracked` });
		totalsTree(this.body, s.rolled, s.names, { rows: this.plugin.store.rowMap(), ratings: s.ratings, scale: this.plugin.store.shared.rating, open: 1 });
	}

	private gaps(days: Day[]) {
		const s = sumDays(days);
		this.body.createDiv({ cls: "hours-muted hours-count", text: `${duration(s.untracked)} not tracked` });
		const shown = [...days].reverse().filter((d) => d.gaps.length);
		if (!shown.length) this.body.createDiv({ cls: "hours-empty", text: "No gaps." });
		for (const d of shown) {
			const sec = this.body.createDiv({ cls: "hours-day" });
			this.dayHead(sec, d, ` · ${duration(d.untracked)} not tracked`);
			const list = sec.createDiv({ cls: "hours-entries" });
			for (const g of d.gaps) gapRow(list, d.date, g, this.plugin);
		}
	}
}
