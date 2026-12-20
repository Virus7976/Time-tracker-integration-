/**
 * The Today side panel, built from Obsidian's own parts: the nav-header buttons the File explorer has (a
 * side panel hides the view header, so its actions live here, as in every core side pane), tree-item rows
 * and folding sections like Backlinks, the tag pills of Properties. What runs, its tags and note, Stop and
 * Switch; recents (one tap = switch); today's bar and entries, with a menu on each row.
 */
import { Component, ItemView, setIcon, type WorkspaceLeaf } from "obsidian";
import type { Day, DayEntry, Gap } from "./core/day";
import { keyOf } from "./core/paths";
import { joinNote, tagsOf, withoutTags } from "./core/tags";
import { clock, duration, hhmm } from "./core/time";
import type { PathRow } from "./core/paths";
import { choiceFor, dayBar, dot, icon, pathText, rangeText, ratingChoices } from "./render";
import { editEntry, entryMenu, entryRow, fillGap, gapRow, onMenu } from "./rows";
import { tagChips } from "./tags";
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
	private collapsed = new Set<string>();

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
		icon(buttons, "tag", "Tag the running entry", () => void this.plugin.tagRunning(), "clickable-icon nav-action-button");
		icon(buttons, "calendar-range", "Open review", () => void this.plugin.openReview(), "clickable-icon nav-action-button");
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
		const shut = this.collapsed.has(key);
		const item = parent.createDiv({ cls: "tree-item hours-section" + (shut ? " is-collapsed" : "") });
		const self = item.createDiv({ cls: "tree-item-self is-clickable mod-collapsible hours-section-title", attr: { role: "button", tabindex: "0", "aria-expanded": String(!shut), "data-hours-focus": `section-${key}` } });
		const arrow = self.createDiv({ cls: "tree-item-icon collapse-icon" + (shut ? " is-collapsed" : "") });
		setIcon(arrow, "right-triangle");
		self.createDiv({ cls: "tree-item-inner", text: title });
		if (flair) self.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: flair });
		const kids = item.createDiv({ cls: "tree-item-children" });
		kids.toggle(!shut);
		const flip = () => {
			const nowShut = !this.collapsed.has(key);
			if (nowShut) this.collapsed.add(key);
			else this.collapsed.delete(key);
			item.toggleClass("is-collapsed", nowShut);
			arrow.toggleClass("is-collapsed", nowShut);
			self.setAttr("aria-expanded", String(!nowShut));
			kids.toggle(!nowShut);
		};
		self.addEventListener("click", flip);
		self.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" || ev.key === " ") {
				ev.preventDefault();
				flip();
			}
		});
		return kids;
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
		if (run) {
			const top = now.createDiv({ cls: "tree-item-self hours-now-top is-clickable", attr: { role: "button", tabindex: "0", "aria-label": `Edit ${run.shown}`, "data-hours-focus": "now-top" } });
			dot(top, run.shown, rows);
			pathText(top, run.shown, "hours-now-path");
			this.timeEl = top.createDiv({ cls: "hours-now-time", text: clock(this.plugin.elapsed()) });
			top.addEventListener("click", () => editEntry(this.plugin, run));
			top.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					editEntry(this.plugin, run);
				}
			});
			onMenu(top, (at) => entryMenu(this.plugin, run, at));
			now.createDiv({ cls: "hours-now-meta", text: `Since ${hhmm(run.start)}${run.device !== store.device ? ` · on ${run.device}` : ""} · ${duration(day.total)} today` });
			tagChips(now, this.plugin, { note: () => run.note, save: (note) => this.plugin.setNote(run, note) });
			const note = noteRow(now).createEl("input", { cls: "hours-now-note", attr: { type: "text", placeholder: "Add a note…", "aria-label": "Note for the running entry", "data-hours-focus": "now-note" } });
			note.value = withoutTags(run.note);
			const save = () => {
				const v = joinNote(note.value, tagsOf(run.note));
				if (v !== run.note) void this.plugin.setNote(run, v);
			};
			note.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" && !ev.isComposing) {
					ev.preventDefault();
					// Saves on the way out; the keyboard stays in the panel.
					this.keepFocus();
				}
			});
			note.addEventListener("blur", save);
			const acts = now.createDiv({ cls: "hours-now-actions" });
			const stop = acts.createEl("button", { text: "Stop", cls: "mod-cta", attr: { "data-hours-focus": "now-stop" } });
			stop.addEventListener("click", () => void this.plugin.stopNow());
			const sw = acts.createEl("button", { text: "Switch", attr: { "data-hours-focus": "now-switch" } });
			sw.addEventListener("click", () => this.plugin.pick());
		} else {
			now.createDiv({ cls: "hours-now-idle", text: "Nothing running" });
			if (day.total > 0) now.createDiv({ cls: "hours-now-meta", text: `${duration(day.total)} today` });
			const acts = now.createDiv({ cls: "hours-now-actions" });
			const start = acts.createEl("button", { text: "Start…", cls: "mod-cta", attr: { "data-hours-focus": "now-start" } });
			start.addEventListener("click", () => this.plugin.pick());
		}

		// Recents: one tap switches.
		const list = recents.filter((p) => !run || keyOf(p) !== keyOf(run.shown));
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
				row.addEventListener("keydown", (ev) => {
					if (ev.key === "Enter" || ev.key === " ") {
						ev.preventDefault();
						go();
					}
				});
			}
		}

		// Today's bar and entries, gaps in between.
		const box = this.section(b, "today", "Today", day.total ? duration(day.total) : "");
		dayBar(box, day, { rows, onEntry: (e) => editEntry(this.plugin, e), onGap: (g) => fillGap(this.plugin, day.date, g) });
		const ul = box.createDiv({ cls: "hours-entries" });
		const items: (DayEntry | Gap)[] = [...day.entries, ...day.gaps.filter((g) => g.end - g.start >= 5)].sort((x, y) => x.start - y.start);
		if (!day.entries.length) ul.createDiv({ cls: "hours-empty", text: "Nothing tracked yet today." });
		for (const it of items) {
			if ("id" in it) entryRow(ul, it, this.plugin, { rate: true, markdown: { component: this.part, sourcePath: "" } });
			else gapRow(ul, day.date, it, this.plugin);
		}
		if (focusKey) {
			// A tag that was just removed: the keyboard goes to the tags' "Add tag" in the same block.
			const block = focusKey.startsWith("tag-") ? (focused?.closest(".hours-ask") ? ".hours-ask " : ".hours-now:not(.hours-ask) ") : "";
			const el = b.querySelector<HTMLElement>(`${block}[data-hours-focus="${CSS.escape(focusKey)}"]`) ?? (block ? b.querySelector<HTMLElement>(`${block}[data-hours-focus="tag-add"]`) : null);
			if (el?.tagName === "INPUT" && kept) {
				(el as HTMLInputElement).value = kept.value;
				(el as HTMLInputElement).setSelectionRange(kept.at, kept.at);
			}
			if (el) el.focus({ preventScroll: true });
			// What had the keyboard is gone (a row that ended): keep it in this panel, so its keys still work.
			else this.keepFocus();
		} else if (focused) this.keepFocus();
		if (this.focusAsk && asking) {
			this.focusAsk = false;
			b.querySelector<HTMLElement>(".hours-ask [data-hours-focus]")?.focus();
		}
		if (day.bad > 0) box.createDiv({ cls: "hours-bad", text: day.bad === 1 ? "1 line could not be read." : `${day.bad} lines could not be read.` });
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

/**
 * Keys like the File explorer's: up and down move between rows, left folds a section (or goes to it),
 * right opens it. Typing in a box is left alone.
 */
function rowKeys(body: HTMLElement, ev: KeyboardEvent): void {
	const t = ev.target as HTMLElement;
	if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
	const row = t.closest<HTMLElement>(".tree-item-self");
	if (!row || !body.contains(row) || row.hasClass("hours-now-note-row")) return;
	const rows = Array.from(body.querySelectorAll<HTMLElement>(".tree-item-self[tabindex]")).filter((r) => r.isShown());
	const i = rows.indexOf(row);
	const section = row.hasClass("hours-section-title") ? row : null;
	const shut = !!section?.parentElement?.hasClass("is-collapsed");
	let to: HTMLElement | undefined;
	if (ev.key === "ArrowDown") to = rows[i + 1];
	else if (ev.key === "ArrowUp") to = rows[i - 1];
	else if (ev.key === "Home") to = rows[0];
	else if (ev.key === "End") to = rows[rows.length - 1];
	else if (ev.key === "ArrowLeft") {
		if (section && !shut) section.click();
		else to = row.closest(".hours-section")?.querySelector<HTMLElement>(":scope > .hours-section-title") ?? undefined;
		if (to === row) to = undefined;
	} else if (ev.key === "ArrowRight") {
		if (section && shut) section.click();
		else if (section) to = rows[i + 1];
	} else return;
	ev.preventDefault();
	to?.focus();
	to?.scrollIntoView({ block: "nearest" });
}
