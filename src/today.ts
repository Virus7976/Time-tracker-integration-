/** The Today side panel: what runs, Stop and Switch, recents (one tap = switch), today's bar and entries. */
import { Component, ItemView, type WorkspaceLeaf } from "obsidian";
import type { Day, DayEntry, Gap } from "./core/day";
import { keyOf } from "./core/paths";
import { clock, duration, hhmm } from "./core/time";
import { dayBar, dot, icon, pathText } from "./render";
import { editEntry, entryRow, fillGap, gapRow } from "./rows";
import type HoursPlugin from "./main";

export const TODAY_VIEW = "hours-today";

export class TodayView extends ItemView {
	private body!: HTMLElement;
	private timeEl: HTMLElement | null = null;
	private drawing = false;
	private again = false;
	private part = new Component();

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
		icon(buttons, "play", "Switch…", () => this.plugin.pick(), "clickable-icon nav-action-button");
		icon(buttons, "square", "Stop", () => void this.plugin.stopNow(), "clickable-icon nav-action-button");
		icon(buttons, "message-square", "Add a note to the running entry", () => void this.plugin.noteRunning(), "clickable-icon nav-action-button");
		icon(buttons, "calendar-range", "Open review", () => void this.plugin.openReview(), "clickable-icon nav-action-button");
		this.body = this.contentEl.createDiv({ cls: "hours-today-body" });
		this.registerEvent(this.plugin.events.on("change", () => void this.draw()));
		this.registerEvent(this.plugin.events.on("tick", () => this.tick()));
		this.registerEvent(this.plugin.events.on("minute", () => void this.draw()));
		await this.draw();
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

	private render(day: Day, recents: string[]) {
		const store = this.plugin.store;
		const rows = store.rowMap();
		const run = this.plugin.running;
		const b = this.body;
		b.empty();
		this.removeChild(this.part);
		this.part = this.addChild(new Component());
		this.timeEl = null;

		// What runs now.
		const now = b.createDiv({ cls: "hours-now" + (run ? " is-running" : "") });
		if (run) {
			const top = now.createDiv({ cls: "hours-now-top" });
			dot(top, run.shown, rows);
			pathText(top, run.shown, "hours-now-path");
			this.timeEl = now.createDiv({ cls: "hours-now-time", text: clock(this.plugin.elapsed()) });
			const meta = now.createDiv({ cls: "hours-now-meta" });
			meta.setText(`Since ${hhmm(run.start)}${run.device !== store.device ? ` · on ${run.device}` : ""} · ${duration(day.total)} today`);
			const acts = now.createDiv({ cls: "hours-now-actions" });
			const stop = acts.createEl("button", { text: "Stop", cls: "mod-cta" });
			stop.addEventListener("click", () => void this.plugin.stopNow());
			const sw = acts.createEl("button", { text: "Switch" });
			sw.addEventListener("click", () => this.plugin.pick());
			const note = now.createEl("input", { cls: "hours-now-note", attr: { type: "text", placeholder: "Add a note…", "aria-label": "Note for the running entry" } });
			note.value = run.note;
			const save = () => {
				const v = note.value.trim();
				if (v !== run.note) void this.plugin.setNote(run, v);
			};
			note.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" && !ev.isComposing) {
					ev.preventDefault();
					note.blur();
				}
			});
			note.addEventListener("blur", save);
		} else {
			now.createDiv({ cls: "hours-now-idle", text: "Nothing running" });
			const start = now.createEl("button", { text: "Start…", cls: "mod-cta" });
			start.addEventListener("click", () => this.plugin.pick());
			if (day.total > 0) now.createDiv({ cls: "hours-now-meta", text: `${duration(day.total)} today` });
		}

		// Recents: one tap switches.
		const list = recents.filter((p) => !run || keyOf(p) !== keyOf(run.shown));
		if (list.length) {
			b.createDiv({ cls: "hours-section-title", text: "Recent" });
			const box = b.createDiv({ cls: "hours-recents" });
			for (const p of list) {
				const row = box.createDiv({ cls: "tree-item-self is-clickable hours-recent", attr: { tabindex: "0", role: "button", "aria-label": `Start ${p}` } });
				const inner = row.createDiv({ cls: "tree-item-inner" });
				dot(inner, p, rows);
				pathText(inner, p);
				const min = day.rolled.get(keyOf(p));
				if (min) row.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: duration(min) });
				const go = () => void this.plugin.startPath(p);
				row.addEventListener("click", go);
				row.addEventListener("keydown", (ev) => {
					if (ev.key === "Enter" || ev.key === " ") {
						ev.preventDefault();
						go();
					}
				});
			}
		}

		// Today's bar and entries, gaps in between.
		b.createDiv({ cls: "hours-section-title", text: "Today" });
		dayBar(b, day, { rows, onEntry: (e) => editEntry(this.plugin, e), onGap: (g) => fillGap(this.plugin, day.date, g) });
		const ul = b.createDiv({ cls: "hours-entries" });
		const items: (DayEntry | Gap)[] = [...day.entries, ...day.gaps.filter((g) => g.end - g.start >= 5)].sort((x, y) => x.start - y.start);
		if (!day.entries.length) ul.createDiv({ cls: "hours-empty", text: "Nothing tracked yet today." });
		for (const it of items) {
			if ("id" in it) entryRow(ul, it, this.plugin, { rate: true, markdown: { component: this.part, sourcePath: "" } });
			else gapRow(ul, day.date, it, this.plugin);
		}
		if (day.bad > 0) b.createDiv({ cls: "hours-bad", text: day.bad === 1 ? "1 line could not be read." : `${day.bad} lines could not be read.` });
	}
}
