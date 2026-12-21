/**
 * The Today side panel, built from Obsidian's own parts: a nav-header button like the File explorer's (a
 * side panel hides the view header, so its actions live here, as in every core side pane), tree-item rows
 * and folding sections like Backlinks, the tag pills of Properties. What runs, its tags and note, Stop and
 * Switch; recents (one tap = switch); today's bar and entries, with a menu on each row.
 */
import { Component, ItemView, setIcon, type WorkspaceLeaf } from "obsidian";
import { newestFirst, type Day, type DayEntry } from "./core/day";
import { keyOf } from "./core/paths";
import { hasTag, joinNote, tagsOf, withoutTags } from "./core/tags";
import { clock, duration, hhmm } from "./core/time";
import type { PathRow } from "./core/paths";
import { choiceFor, dayBar, dot, icon, moodBar, pathText, rangeText, ratingChoices } from "./render";
import { colourDot, paintTags, tagColour } from "./colours";
import { badLinesRow, editEntry, entryMenu, entryRow, fillGap, gapRow, onMenu, pathMenu, rowKeys, section } from "./rows";
import { tagChips, tagMenu } from "./tags";
import type HoursPlugin from "./main";

export const TODAY_VIEW = "hours-today";

export class TodayView extends ItemView {
	private body!: HTMLElement;
	private timeEl: HTMLElement | null = null;
	private drawing = false;
	private again = false;
	private part = new Component();
	/** Put the keyboard on "How was it?" when it next draws (Stop was pressed in this panel). */
	focusAsk = false;
	/** Sections folded shut in this panel. */
	private collapsed = new Set<string>(["tags"]);
	/** "Show only this tag": today's bar and list show only entries with it. */
	private filter: string | null = null;
	/** Header buttons, shown or hidden for what runs. */
	private head: Record<"start" | "stop" | "switch" | "tag" | "note", HTMLElement> | null = null;
	/** Opens the tag box of what runs (set each draw). */
	private openTag: (() => void) | null = null;
	/** The tag box of what runs is open (it stays open through a redraw). */
	private tagOpen = false;
	/** The note box of what runs is open. */
	private noteOpen = false;
	/** Put the keyboard on this row after the next draw. */
	private focusNext: string | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: HoursPlugin,
	) {
		super(leaf);
	}

	getViewType() {
		return TODAY_VIEW;
	}
	getDisplayText() {
		return "Today";
	}
	getIcon() {
		return "timer";
	}

	async onOpen() {
		this.contentEl.empty();
		this.contentEl.addClass("hours-today");
		const head = this.contentEl.createDiv({ cls: "nav-header" });
		const buttons = head.createDiv({ cls: "nav-buttons-container" });
		// The pane's actions as icons in its header, the way the File explorer has New note and New folder.
		// They show for what runs (Stop, Switch, Tag, Note) or for nothing running (Start).
		const nav = (name: string, label: string, go: () => void) => icon(buttons, name, label, go, "clickable-icon nav-action-button");
		this.head = {
			start: nav("play", "Start a timer", () => this.plugin.pick()),
			stop: nav("square", "Stop", () => void this.plugin.stopNow()),
			switch: nav("arrow-left-right", "Switch to another timer", () => this.plugin.pick()),
			tag: nav("tag", "Add a tag", () => this.openTag?.()),
			note: nav("pencil", "Add a note", () => this.openNote()),
		};
		nav("calendar-range", "Open review", () => void this.plugin.openReview());
		this.body = this.contentEl.createDiv({ cls: "hours-today-body" });
		this.body.addEventListener("keydown", (ev) => rowKeys(this.body, ev));
		this.registerEvent(this.plugin.events.on("change", () => void this.draw()));
		this.registerEvent(this.plugin.events.on("tick", () => this.tick()));
		this.registerEvent(this.plugin.events.on("minute", () => void this.draw()));
		this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => leaf === this.leaf && this.showTab()));
		this.registerEvent(this.app.workspace.on("resize", () => this.showTab()));
		await this.draw();
		this.showTab();
	}

	/**
	 * A sidebar holding more tabs than fit scrolls its tab strip sideways, with no scrollbar. On Windows and
	 * Linux the last tab then sits under the window's minimise, maximise and close buttons, out of reach.
	 * Slide the strip, and only the strip, so this tab can be seen and tapped. Nothing else is scrolled.
	 */
	showTab() {
		const tab = this.containerEl.closest(".workspace-tabs")?.querySelector<HTMLElement>(`.workspace-tab-header[data-type="${TODAY_VIEW}"]`);
		const strip = tab?.parentElement;
		if (!tab || !strip || strip.scrollWidth <= strip.clientWidth) return;
		const s = strip.getBoundingClientRect();
		const t = tab.getBoundingClientRect();
		if (t.right > s.right) strip.scrollLeft += Math.ceil(t.right - s.right);
		else if (t.left < s.left) strip.scrollLeft -= Math.ceil(s.left - t.left);
	}

	private tick() {
		if (this.timeEl) this.timeEl.setText(clock(this.plugin.elapsed()));
	}

	async draw() {
		// One draw at a time; a change during a draw draws once more after.
		if (this.drawing) {
			this.again = true;
			return;
		}
		this.drawing = true;
		try {
			const store = this.plugin.store;
			const today = store.nowPoint().date;
			const [days, recents] = await Promise.all([store.days(today, today), store.recents(8)]);
			this.render(days[0], recents);
		} finally {
			this.drawing = false;
			if (this.again) {
				this.again = false;
				void this.draw();
			}
		}
	}

	/** A collapsible section, the way Backlinks shows "Linked mentions". Returns where its rows go. */
	private section(parent: HTMLElement, key: string, title: string, flair = ""): HTMLElement {
		return section(parent, key, title, this.collapsed, { flair });
	}

	/**
	 * "How was it?" in the panel: Bad · OK · Good (arrow keys move between them), tags, a note line, Done
	 * and Skip. Enter in the note saves and closes; Esc skips.
	 */
	private renderAsk(parent: HTMLElement, e: DayEntry, rows: Map<string, PathRow>) {
		const plugin = this.plugin;
		const scale = plugin.store.shared.rating;
		const box = parent.createDiv({ cls: "tree-item hours-now hours-ask", attr: { role: "group", "aria-label": `How was ${e.shown}?` } });
		box.addEventListener("keydown", (ev) => {
			if (ev.key === "Escape") {
				ev.preventDefault();
				ev.stopPropagation();
				plugin.endReflect();
			}
		});
		const top = box.createDiv({ cls: "hours-now-top hours-ask-top" });
		dot(top, e.shown, rows);
		pathText(top, e.shown, "hours-now-path");
		top.createDiv({ cls: "hours-now-time", text: duration(e.min) });
		box.createDiv({ cls: "hours-now-meta", text: `${rangeText(e)} · How was it?` });
		if (scale !== "off") {
			const faces = box.createDiv({ cls: "hours-now-actions hours-ask-faces" });
			const now = choiceFor(e.rating, scale);
			const buttons: HTMLButtonElement[] = [];
			for (const [value, label, ic] of ratingChoices(scale)) {
				const btn = faces.createEl("button", { cls: "hours-ask-face" + (now === value ? " mod-cta" : ""), attr: { "aria-label": label, "aria-pressed": String(now === value), "data-hours-focus": `ask-${value}` } });
				setIcon(btn.createSpan({ cls: "hours-ask-icon" }), ic);
				btn.createSpan({ text: label });
				btn.addEventListener("click", () => {
					const r = choiceFor(e.rating, scale) === value ? null : value;
					e.rating = r;
					void plugin.rate(e, r);
				});
				buttons.push(btn);
			}
			faces.addEventListener("keydown", (ev) => {
				const i = buttons.indexOf(ev.target as HTMLButtonElement);
				if (i < 0) return;
				const step = ev.key === "ArrowRight" || ev.key === "ArrowDown" ? 1 : ev.key === "ArrowLeft" || ev.key === "ArrowUp" ? -1 : 0;
				if (!step) return;
				ev.preventDefault();
				buttons[(i + step + buttons.length) % buttons.length].focus();
			});
		}
		tagChips(box, plugin, {
			note: () => e.note,
			save: async (note) => {
				e.note = note;
				await plugin.setNote(e, note);
			},
		});
		const input = noteRow(box).createEl("input", { cls: "hours-now-note", attr: { type: "text", placeholder: "What did you do? (optional)", "aria-label": "Note", "data-hours-focus": "ask-note" } });
		input.value = withoutTags(e.note);
		const saveNote = async () => {
			const note = joinNote(input.value, tagsOf(e.note));
			if (note === e.note) return;
			e.note = note;
			await plugin.setNote(e, note);
		};
		input.addEventListener("blur", () => void saveNote());
		input.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" && !ev.isComposing) {
				ev.preventDefault();
				void saveNote().then(() => plugin.endReflect());
			}
		});
		const acts = box.createDiv({ cls: "hours-now-actions" });
		const done = acts.createEl("button", { text: "Done", cls: "mod-cta", attr: { "data-hours-focus": "ask-done" } });
		done.addEventListener("click", () => void saveNote().then(() => plugin.endReflect()));
		const skip = acts.createEl("button", { text: "Skip", attr: { "data-hours-focus": "ask-skip" } });
		skip.addEventListener("click", () => plugin.endReflect());
	}

	/** Turns "Show only this tag" on (or off, for the same tag again). */
	setFilter(tag: string | null) {
		this.filter = tag && this.filter?.toLowerCase() !== tag.toLowerCase() ? tag : null;
		this.collapsed.delete("today");
		void this.draw().then(() => {
			// The keyboard goes to the filter line (or the Today heading once it is off), where the change shows.
			const at = this.body.querySelector<HTMLElement>(this.filter ? ".hours-filter-row" : '[data-hours-focus="section-today"]');
			at?.focus();
		});
	}

	/** "Only #physics · 1h 10m · Clear" above the list while a tag filter is on. */
	private filterRow(parent: HTMLElement, tag: string, shown: DayEntry[]) {
		const min = shown.reduce((n, e) => n + e.min, 0);
		const row = parent.createDiv({ cls: "tree-item-self is-clickable hours-filter-row", attr: { tabindex: "0", role: "button", "aria-label": `Showing only #${tag}. Enter shows all.`, "data-hours-focus": "filter", "data-hours-tag": tag } });
		const inner = row.createDiv({ cls: "tree-item-inner" });
		setIcon(inner.createSpan({ cls: "hours-filter-icon" }), "filter");
		inner.createSpan({ text: "Only" });
		inner.createSpan({ cls: "hours-filter-tag", text: `#${tag}` });
		row.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: `${duration(min)} · Clear` });
		paintTags(this.plugin, parent);
		const clear = () => this.setFilter(null);
		row.addEventListener("click", clear);
		row.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" || ev.key === " " || ev.key === "Delete" || ev.key === "Backspace") {
				ev.preventDefault();
				ev.stopPropagation();
				clear();
			}
		});
	}

	/**
	 * Today's tags, most time first, like the Tags pane: a dot in the tag's colour, its name and time. Click
	 * (or Enter) shows only that tag's entries; right-click for its colour.
	 */
	private tagsSection(parent: HTMLElement, day: Day) {
		const time = new Map<string, { tag: string; min: number }>();
		for (const e of day.entries)
			for (const t of tagsOf(e.note)) {
				const k = t.toLowerCase();
				const c = time.get(k) ?? { tag: t, min: 0 };
				c.min += e.min;
				time.set(k, c);
			}
		if (!time.size) return;
		const list = [...time.values()].sort((a, b) => b.min - a.min || a.tag.localeCompare(b.tag));
		const box = this.section(parent, "tags", "Tags", String(list.length));
		for (const c of list) {
			const on = this.filter?.toLowerCase() === c.tag.toLowerCase();
			const row = box.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self is-clickable hours-tag-row" + (on ? " is-active" : ""), attr: { tabindex: "0", role: "button", "aria-pressed": String(on), "aria-label": on ? `Show all, not only #${c.tag}` : `Show only #${c.tag}`, "data-hours-focus": `tagrow-${c.tag.toLowerCase()}`, "data-hours-tag": c.tag, "data-sidebar-jump-label": c.tag } });
			const inner = row.createDiv({ cls: "tree-item-inner" });
			colourDot(inner, tagColour(this.plugin, c.tag));
			inner.createSpan({ cls: "hours-tag-name", text: `#${c.tag}` });
			row.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: duration(c.min) });
			const go = () => this.setFilter(c.tag);
			row.addEventListener("click", go);
			row.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					go();
				}
			});
			onMenu(row, (at) => tagMenu(this.plugin, c.tag, at, { back: row, filter: (t) => this.setFilter(t) }));
		}
	}

	/** Opens the note box of what runs, in place. */
	private openNote() {
		if (!this.plugin.running) return;
		this.noteOpen = true;
		void this.draw().then(() => this.body.querySelector<HTMLInputElement>(".hours-now-note")?.focus());
	}

	/** Back to the running row, after a box closed from the keyboard. */
	private focusNow() {
		this.body.querySelector<HTMLElement>('[data-hours-focus="now-top"]')?.focus();
	}

	/** The keyboard stays in the panel (as Sidebar Jump leaves it) instead of falling to the page. */
	private keepFocus() {
		const pane = this.containerEl;
		if (!pane.hasAttribute("tabindex")) pane.setAttribute("tabindex", "-1");
		pane.focus({ preventScroll: true });
	}

	private render(day: Day, recents: string[]) {
		const store = this.plugin.store;
		const rows = store.rowMap();
		const run = this.plugin.running;
		const b = this.body;
		// Keep the keyboard, and what is being typed, where it was through a redraw.
		const active = b.doc.activeElement;
		const focused = active && b.contains(active) ? (active as HTMLElement) : null;
		const focusKey = focused?.getAttr("data-hours-focus") ?? null;
		const kept = focused?.tagName === "INPUT" ? { value: (focused as HTMLInputElement).value, at: (focused as HTMLInputElement).selectionStart } : null;
		b.empty();
		this.removeChild(this.part);
		this.part = this.addChild(new Component());
		this.timeEl = null;

		// "How was it?" for what just stopped, where Stop was.
		const asking = this.plugin.reflecting;
		if (asking) this.renderAsk(b, asking, rows);

		// What runs now.
		const now = b.createDiv({ cls: "tree-item hours-now" + (run ? " is-running" : "") + (asking && !run ? " hours-hidden" : "") });
		const h = this.head;
		if (h) {
			h.start.toggleClass("hours-hidden", !!run);
			for (const el of [h.stop, h.switch, h.tag, h.note]) el.toggleClass("hours-hidden", !run);
		}
		this.openTag = null;
		if (run) {
			// One row, like a file in the File explorer: dot, name, and the clock where a count would be.
			const top = now.createDiv({ cls: "tree-item-self hours-now-top is-clickable", attr: { role: "button", tabindex: "0", "aria-label": `Edit ${run.shown}`, "data-hours-focus": "now-top", "data-sidebar-jump-label": run.shown } });
			const inner = top.createDiv({ cls: "tree-item-inner" });
			dot(inner, run.shown, rows);
			pathText(inner, run.shown, "hours-now-path");
			this.timeEl = top.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair hours-now-time", text: clock(this.plugin.elapsed()) });
			top.addEventListener("click", () => editEntry(this.plugin, run));
			top.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					editEntry(this.plugin, run);
				}
			});
			onMenu(top, (at) => entryMenu(this.plugin, run, at));
			now.createDiv({ cls: "hours-now-meta", text: `Since ${hhmm(run.start)}${run.device !== store.device ? ` · on ${run.device}` : ""}` });
			// Tags only when there are some, or the box is open (the header's tag button opens it).
			tagChips(now, this.plugin, {
				note: () => run.note,
				save: (note) => this.plugin.setNote(run, note),
				filter: (t) => this.setFilter(t),
				noAddButton: true,
				startOpen: this.tagOpen,
				picking: (open) => (this.tagOpen = open),
				opener: (open) => (this.openTag = open),
				onDone: () => this.focusNow(),
			});
			// The note: its words as a quiet line (click to change), or a box while it is being written.
			const words = withoutTags(run.note);
			if (this.noteOpen) {
				const note = noteRow(now).createEl("input", { cls: "hours-now-note", attr: { type: "text", placeholder: "What are you doing?", "aria-label": "Note for the running entry", "data-hours-focus": "now-note" } });
				note.value = words;
				let done = false;
				const finish = (keep: boolean, back: boolean) => {
					if (done) return;
					done = true;
					this.noteOpen = false;
					const v = joinNote(note.value, tagsOf(run.note));
					if (keep && v !== run.note) void this.plugin.setNote(run, v);
					else void this.draw();
					if (back) {
						this.focusNext = "now-top";
						window.setTimeout(() => this.focusNow(), 0);
					}
				};
				note.addEventListener("keydown", (ev) => {
					if (ev.isComposing) return;
					if (ev.key === "Enter") {
						ev.preventDefault();
						finish(true, true);
					} else if (ev.key === "Escape") {
						ev.preventDefault();
						ev.stopPropagation();
						finish(false, true);
					}
				});
				note.addEventListener("blur", () => window.setTimeout(() => note.isConnected && finish(true, false), 0));
			} else if (words) {
				const line = now.createDiv({ cls: "tree-item-self is-clickable hours-now-words", attr: { tabindex: "0", role: "button", "aria-label": `Note: ${words}. Enter to change.`, "data-hours-focus": "now-words" } });
				line.setText(words);
				const open = () => this.openNote();
				line.addEventListener("click", open);
				line.addEventListener("keydown", (ev) => {
					if (ev.key === "Enter" || ev.key === " ") {
						ev.preventDefault();
						open();
					}
				});
			}
		} else {
			this.tagOpen = false;
			this.noteOpen = false;
			const idle = now.createDiv({ cls: "tree-item-self is-clickable hours-now-top hours-now-idle", attr: { role: "button", tabindex: "0", "aria-label": "Start a timer", "data-hours-focus": "now-start" } });
			const inner = idle.createDiv({ cls: "tree-item-inner" });
			inner.createSpan({ text: "Nothing running" });
			idle.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: "Start…" });
			const go = () => this.plugin.pick();
			idle.addEventListener("click", go);
			idle.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					go();
				}
			});
		}

		// Recents: one tap switches.
		const list = recents.filter((p) => !run || keyOf(p) !== keyOf(run.shown)).slice(0, 5);
		if (list.length) {
			const box = this.section(b, "recent", "Recent");
			for (const p of list) {
				const row = box.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self is-clickable hours-recent", attr: { tabindex: "0", role: "button", "aria-label": `Start ${p}`, "data-hours-focus": `recent-${keyOf(p)}` } });
				const inner = row.createDiv({ cls: "tree-item-inner" });
				dot(inner, p, rows);
				pathText(inner, p);
				const min = day.rolled.get(keyOf(p));
				if (min) row.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: duration(min) });
				const go = () => void this.plugin.startPath(p);
				row.addEventListener("click", go);
				row.setAttr("data-sidebar-jump-label", p);
				onMenu(row, (at) => pathMenu(this.plugin, p, at, row));
				row.addEventListener("keydown", (ev) => {
					if (ev.key === "Enter" || ev.key === " ") {
						ev.preventDefault();
						go();
					}
				});
			}
		}

		// Today's bar and entries, gaps in between.
		const f = this.filter;
		if (f && !day.entries.some((e) => hasTag(e.note, f))) this.filter = null;
		const filter = this.filter;
		const shows = (e: DayEntry) => !filter || hasTag(e.note, filter);
		const dim = filter ? (e: DayEntry) => !shows(e) : undefined;
		const box = this.section(b, "today", "Today", day.total ? duration(day.total) : "");
		const bar = dayBar(box, day, { rows, onEntry: (e) => editEntry(this.plugin, e), onGap: (g) => fillGap(this.plugin, day.date, g), dim });
		moodBar(bar, day, { scale: store.shared.rating, onEntry: (e) => editEntry(this.plugin, e), dim, legend: false });
		if (filter) this.filterRow(box, filter, day.entries.filter(shows));
		const ul = box.createDiv({ cls: "hours-entries" });
		// Newest first: what runs now on top, gaps between their neighbours. With a tag filter, no gaps.
		// What runs is the row at the top already, so the list starts with what came before it.
		const done = day.entries.filter((e) => !e.running);
		const items = filter ? newestFirst(done.filter(shows), [], 5) : newestFirst(done, day.gaps, 5);
		if (!day.entries.length) ul.createDiv({ cls: "hours-empty", text: "Nothing tracked yet today." });
		for (const it of items) {
			if ("id" in it) entryRow(ul, it, this.plugin, { rate: true, markdown: { component: this.part, sourcePath: "" } });
			else gapRow(ul, day.date, it, this.plugin);
		}
		this.tagsSection(b, day);
		if (focusKey) {
			// A tag that was just removed: the keyboard goes to the tags' "Add tag" in the same block.
			const block = focusKey.startsWith("tag-") ? (focused?.closest(".hours-ask") ? ".hours-ask " : ".hours-now:not(.hours-ask) ") : "";
			const el = b.querySelector<HTMLElement>(`${block}[data-hours-focus="${CSS.escape(focusKey)}"]`) ?? (block ? b.querySelector<HTMLElement>(`${block}[data-hours-focus="tag-add"]`) : null);
			if (el?.tagName === "INPUT" && kept) {
				(el as HTMLInputElement).value = kept.value;
				(el as HTMLInputElement).setSelectionRange(kept.at, kept.at);
			}
			if (el) el.focus({ preventScroll: true });
			// The tag box was open when a tag was added: open it again, so the next tag can be typed.
			if (el && focusKey === "tag-input" && el.hasClass("hours-tag-add")) el.click();
			// What had the keyboard is gone (a row that ended): keep it in this panel, so its keys still work.
			else this.keepFocus();
		} else if (focused) this.keepFocus();
		if (this.focusNext) {
			const el = b.querySelector<HTMLElement>(`[data-hours-focus="${this.focusNext}"]`);
			this.focusNext = null;
			el?.focus({ preventScroll: true });
		}
		if (this.focusAsk && asking) {
			this.focusAsk = false;
			b.querySelector<HTMLElement>(".hours-ask [data-hours-focus]")?.focus();
		}
		if (day.bad > 0) badLinesRow(box, this.plugin, day.date, day.bad);
	}
}

/** A tree row around the note box, so keyboard moves (and Sidebar Jump) stop on it; Enter or a click types. */
function noteRow(parent: HTMLElement): HTMLElement {
	const row = parent.createDiv({ cls: "tree-item-self hours-now-note-row" });
	row.addEventListener("click", (ev) => {
		const input = row.querySelector("input");
		if (input && ev.target !== input) input.focus();
	});
	return row;
}
