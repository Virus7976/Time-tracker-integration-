/**
 * Picking many entries at once, the way the File explorer picks many files: Ctrl (Cmd) + click adds or takes away
 * one, Shift + click takes every row between, Shift + arrow keys grow it, Ctrl + A takes all the rows in the pane,
 * Esc lets go. A plain click lets go and edits as before. Right-click a picked row for what to do to all of them:
 * move them earlier or later, change their path, rate, tag or delete them, each with one Undo.
 *
 * Nothing new shows until something is picked: the rows light up the way picked files do, and the count the pane
 * already has ("12 entries", the Today total) says how many are picked.
 */
import { Menu, Notice, SuggestModal, type App } from "obsidian";
import { pickerKeys } from "./core/keys";
import type { DayEntry } from "./core/day";
import { formatLine } from "./core/line";
import { parseShift, shiftEdit, shiftLabel, STEPS } from "./core/bulk";
import { addTag, tagsOf } from "./core/tags";
import { duration } from "./core/time";
import { choiceFor, ratingChoices } from "./render";
import { PathPicker } from "./picker";
import { TagPicker } from "./tags";
import { confirm } from "./ui";
import type HoursPlugin from "./main";

const keyOf = (e: DayEntry) => `${e.date}|${e.id}`;

/** The rows a pane picks from carry this, with the entry's key. */
export const PICK_ATTR = "data-hours-pick";

export class Selection {
	/** The pane the picked rows are in: picking in another lets these go. */
	private root: HTMLElement | null = null;
	private items = new Map<string, DayEntry>();
	/** Where a Shift + click range starts. */
	private anchor: string | null = null;
	/** Every entry a pane drew, by key, so a range or Ctrl + A can name them. */
	private known = new WeakMap<HTMLElement, DayEntry>();

	constructor(private plugin: HoursPlugin) {}

	get size(): number {
		return this.items.size;
	}

	entries(): DayEntry[] {
		return [...this.items.values()].sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
	}

	has(e: DayEntry): boolean {
		return this.items.has(keyOf(e));
	}

	/** True when the picked rows are in this pane. */
	isIn(root: HTMLElement): boolean {
		return !!this.root && this.items.size > 0 && root.contains(this.root);
	}

	clear(): void {
		if (!this.items.size) return;
		this.items.clear();
		this.anchor = null;
		this.paint();
	}

	/** Wires a row: Space or a modifier click picks, Shift + arrows grow, Ctrl + A takes all, Esc lets go. */
	wire(row: HTMLElement, e: DayEntry, root: () => HTMLElement | null): void {
		row.setAttr(PICK_ATTR, keyOf(e));
		this.known.set(row, e);
		const at = root();
		if (this.items.has(keyOf(e)) && (at === null || at === this.root)) {
			// A redraw of the pane the picks are in: the row is the same entry, picked still. Take the newer copy.
			// (The same entry shown in another pane is not picked there.)
			this.items.set(keyOf(e), e);
			row.addClass("is-selected");
			row.setAttr("aria-selected", "true");
		}
		// Capture, so this runs before the row's own click (which edits).
		row.addEventListener(
			"click",
			(ev) => {
				const r = root();
				if (!r) return;
				if (ev.ctrlKey || ev.metaKey) {
					ev.stopImmediatePropagation();
					ev.preventDefault();
					this.toggle(r, row, e);
				} else if (ev.shiftKey) {
					ev.stopImmediatePropagation();
					ev.preventDefault();
					this.range(r, row);
				} else if (this.items.size) this.clear();
			},
			{ capture: true },
		);
		// Space picks or lets go of this row, before the row's own keys (Enter still opens it).
		row.addEventListener(
			"keydown",
			(ev) => {
				const r = root();
				if (!r || ev.target !== row || ev.key !== " " || ev.ctrlKey || ev.metaKey || ev.altKey) return;
				ev.preventDefault();
				ev.stopImmediatePropagation();
				this.toggle(r, row, e);
			},
			{ capture: true },
		);
		row.addEventListener("keydown", (ev) => {
			const r = root();
			if (!r || ev.target !== row) return;
			if (ev.shiftKey && (ev.key === "ArrowDown" || ev.key === "ArrowUp")) {
				const rows = this.rowsIn(r);
				const next = rows[rows.indexOf(row) + (ev.key === "ArrowDown" ? 1 : -1)];
				if (!next) return;
				ev.preventDefault();
				ev.stopPropagation();
				if (!this.items.size || this.root !== r) this.toggle(r, row, e);
				const ne = this.known.get(next);
				if (ne && !this.items.has(keyOf(ne))) this.add(r, ne);
				else if (ne) {
					// Going back over a picked row lets the one left behind go, as in a file list.
					this.items.delete(keyOf(e));
					this.paint();
				}
				next.focus();
				next.scrollIntoView({ block: "nearest" });
			} else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "a") {
				ev.preventDefault();
				ev.stopPropagation();
				// All of this pane: picks in another pane let go first.
				if (this.root !== r) {
					this.items.clear();
					this.anchor = null;
				}
				this.root = r;
				for (const x of this.rowsIn(r)) {
					const xe = this.known.get(x);
					if (xe) this.items.set(keyOf(xe), xe);
				}
				this.paint();
			} else if (ev.key === "Escape" && this.items.size) {
				ev.preventDefault();
				ev.stopPropagation();
				this.clear();
			}
		});
	}

	private rowsIn(r: HTMLElement): HTMLElement[] {
		return Array.from(r.querySelectorAll<HTMLElement>(`[${PICK_ATTR}]`)).filter((x) => x.isShown());
	}

	private add(r: HTMLElement, e: DayEntry) {
		if (this.root !== r) {
			this.items.clear();
			this.root = r;
		}
		this.items.set(keyOf(e), e);
		this.paint();
	}

	private toggle(r: HTMLElement, row: HTMLElement, e: DayEntry) {
		if (this.root !== r) {
			this.items.clear();
			this.root = r;
		}
		const k = keyOf(e);
		if (this.items.has(k)) this.items.delete(k);
		else this.items.set(k, e);
		this.anchor = k;
		this.paint();
		row.focus();
	}

	private range(r: HTMLElement, row: HTMLElement) {
		const rows = this.rowsIn(r);
		const to = rows.indexOf(row);
		const from = this.root === r && this.anchor ? rows.findIndex((x) => x.getAttr(PICK_ATTR) === this.anchor) : -1;
		if (this.root !== r) {
			this.items.clear();
			this.root = r;
		}
		const [a, b] = from < 0 ? [to, to] : from < to ? [from, to] : [to, from];
		for (const x of rows.slice(a, b + 1)) {
			const xe = this.known.get(x);
			if (xe) this.items.set(keyOf(xe), xe);
		}
		if (from < 0) this.anchor = row.getAttr(PICK_ATTR);
		this.paint();
	}

	/** Lights the picked rows in every pane, and tells the panes their counts changed. */
	private paint() {
		for (const el of Array.from(activeDocument.querySelectorAll<HTMLElement>(`[${PICK_ATTR}]`))) {
			const on = this.items.has(el.getAttr(PICK_ATTR) ?? "") && !!this.root?.contains(el);
			el.toggleClass("is-selected", on);
			if (on) el.setAttr("aria-selected", "true");
			else el.removeAttribute("aria-selected");
		}
		if (!this.items.size) this.root = null;
		this.plugin.events.trigger("selection");
	}

	/** "3 selected · 2h 10m", for a pane's count. */
	words(): string {
		const min = [...this.items.values()].reduce((s, e) => s + e.min, 0);
		return `${this.items.size} selected · ${duration(min)}`;
	}
}

/** What to do to every picked entry: the menu on a picked row. */
export function bulkMenu(plugin: HoursPlugin, at: { x: number; y: number }): Menu {
	const list = plugin.selection.entries();
	const n = list.length;
	const scale = plugin.store.shared.rating;
	const m = new Menu();
	m.addItem((i) => i.setTitle(`Move ${n} entries earlier or later…`).setIcon("move-horizontal").onClick(() => shiftPicked(plugin)));
	m.addItem((i) => i.setTitle("Change path…").setIcon("folder-input").onClick(() => pathPicked(plugin)));
	m.addItem((i) => i.setTitle("Add tag…").setIcon("tag").onClick(() => tagPicked(plugin)));
	if (scale !== "off") {
		m.addSeparator();
		for (const [value, label, ic] of ratingChoices(scale)) {
			const all = list.every((e) => choiceFor(e.rating, scale) === value);
			m.addItem((i) =>
				i
					.setTitle(scale === "stars" ? `★${label}` : label)
					.setIcon(ic)
					.setChecked(all)
					.onClick(() => void plugin.changeMany(list, () => ({ rating: all ? null : value }), all ? `Took the rating off ${n} entries.` : `Rated ${n} entries ${scale === "stars" ? `★${label}` : label}.`)),
			);
		}
	}
	m.addSeparator();
	m.addItem((i) =>
		i
			.setTitle("Copy lines")
			.setIcon("copy")
			.onClick(() => void navigator.clipboard.writeText(list.map(formatLine).join("\n")).then(() => new Notice(`${n} lines copied.`))),
	);
	m.addItem((i) => i.setTitle("Clear selection").setIcon("x").onClick(() => plugin.selection.clear()));
	m.addSeparator();
	m.addItem((i) =>
		i
			.setTitle(`Delete ${n} entries`)
			.setIcon("trash-2")
			.setWarning(true)
			.onClick(() => void deletePicked(plugin)),
	);
	m.showAtPosition(at);
	return m;
}

/** Moves every picked entry by the same minutes: a picker of steps, or type your own ("-20", "1h later"). */
export function shiftPicked(plugin: HoursPlugin): void {
	const list = plugin.selection.entries();
	if (!list.length) return;
	new ShiftPicker(plugin.app, plugin, list, (by) => void plugin.shiftMany(list, by)).open();
}

export function pathPicked(plugin: HoursPlugin): void {
	const list = plugin.selection.entries();
	if (!list.length) return;
	new PathPicker(plugin.app, plugin, (r) => r.path && void plugin.changeMany(list, () => ({ path: r.path }), `Moved ${list.length} entries to ${r.path}.`), {
		allowAgo: false,
		placeholder: `Change ${list.length} entries to…`,
		verb: "change",
		newWord: "New: ",
	}).open();
}

export function tagPicked(plugin: HoursPlugin): void {
	const list = plugin.selection.entries();
	if (!list.length) return;
	const common = tagsOf(list[0].note).filter((t) => list.every((e) => tagsOf(e.note).some((x) => x.toLowerCase() === t.toLowerCase())));
	new TagPicker(plugin.app, plugin, common, (tag) => void plugin.changeMany(list, (e) => ({ note: addTag(e.note, tag) }), `Tagged ${list.length} entries #${tag}.`)).open();
}

export async function deletePicked(plugin: HoursPlugin): Promise<void> {
	const list = plugin.selection.entries();
	if (!list.length) return;
	const min = list.reduce((s, e) => s + e.min, 0);
	const ok = await confirm(plugin.app, { title: `Delete ${list.length} entries?`, body: `${duration(min)} in all.`, ok: "Delete", warning: true });
	if (ok !== "ok") return;
	await plugin.deleteMany(list);
}

/** The steps to move by, and whatever is typed, each with how many would move. */
class ShiftPicker extends SuggestModal<number> {
	constructor(
		app: App,
		private plugin: HoursPlugin,
		private list: DayEntry[],
		private onPick: (by: number) => void,
	) {
		super(app);
		this.setPlaceholder(`Move ${list.length} entries by… (-15, 1h later)`);
		this.setInstructions(pickerKeys("move them", [{ command: "-20, 1h later", purpose: "move by what you type" }]));
	}

	getSuggestions(q: string): number[] {
		const typed = parseShift(q);
		const t = q.trim().toLowerCase();
		const steps = STEPS.filter((s) => !t || shiftLabel(s).includes(t) || duration(Math.abs(s)).includes(t));
		return typed !== null ? [typed, ...steps.filter((s) => s !== typed)] : steps;
	}

	renderSuggestion(by: number, el: HTMLElement): void {
		const now = this.plugin.store.nowPoint();
		const moved = this.list.filter((e) => shiftEdit(e, by, now.date, now.minute)).length;
		el.addClass("mod-complex");
		el.createDiv({ cls: "suggestion-content" }).createDiv({ cls: "suggestion-title", text: `${duration(Math.abs(by))} ${by > 0 ? "later" : "earlier"}` });
		el.createDiv({ cls: "suggestion-aux" }).createSpan({ cls: "suggestion-flair hours-muted", text: moved === this.list.length ? shiftLabel(by) : `${shiftLabel(by)} · ${moved} of ${this.list.length} can move` });
	}

	onChooseSuggestion(by: number): void {
		this.onPick(by);
	}
}
