/** An entry row and a gap row (Obsidian tree items), the same in the panel, the code block and Review. */
import { addDailyTask, addStep, editFunnel, setAim } from "./pyramid";
import { readSteps } from "./core/funnel";
import { aimOf } from "./core/aims";
import { Keymap, MarkdownRenderer, Menu, Notice, setIcon, type Component } from "obsidian";
import type { DayEntry, Gap } from "./core/day";
import { formatLine } from "./core/line";
import { joinOf, keepTrims, samePath, trimWords, type Overlap } from "./core/overlaps";
import { isOffPath } from "./core/offClock";
import { isUnder, keyOf } from "./core/paths";
import { pathMenuItems, type PathAction } from "./core/pathMenu";
import { tagsOf } from "./core/tags";
import { addDays, duration, hhmm } from "./core/time";
import { EntryModal } from "./edit";
import { PathPicker } from "./picker";
import { choiceFor, dot, pathText, rangeText, ratingChoices, ratingMark } from "./render";
import { searchTag, TagsModal, wireTags } from "./tags";
import { confirm } from "./ui";
import { WAITING_PATH } from "./core/store";
import { paintTags, pathColourMenu } from "./colours";
import { bulkMenu } from "./select";
import type HoursPlugin from "./main";

export interface RowOptions {
	/** Render the note as markdown (links, tags) inside this component; plain text when absent. */
	markdown?: { component: Component; sourcePath: string };
	/** Highlight these words in the note and path. */
	mark?: string[];
}

export function editEntry(plugin: HoursPlugin, e: DayEntry): void {
	new EntryModal(plugin.app, plugin, e).open();
}

/** Fills a gap: pick what it was and it is saved at once. The Notice after offers Edit and Undo. */
export function fillGap(plugin: HoursPlugin, date: string, g: Gap): void {
	new PathPicker(plugin.app, plugin, (r) => void plugin.addBlock(r.path, g.start, g.end, date), {
		allowAgo: false,
		verb: "fill",
		newWord: "New: ",
		placeholder: `What were you doing ${hhmm(g.start)} – ${hhmm(g.end)}?`,
	}).open();
}

/** Puts this one entry on another path (a picker of your paths). Other entries keep theirs. */
export function changePath(plugin: HoursPlugin, e: DayEntry): void {
	new PathPicker(
		plugin.app,
		plugin,
		(r) => {
			if (!r.path || r.path === e.path) return;
			void plugin.store
				.edit(e.date, e.id, { path: r.path })
				.then((was) => {
					plugin.changed();
					// Only the path goes back: an end or tag added since stays.
					plugin.undoNotice(`Moved to ${r.path}.`, () => plugin.store.edit(e.date, e.id, { path: was.entry.path }));
				})
				.catch((x) => new Notice(`Could not change: ${x instanceof Error ? x.message : String(x)}`));
		},
		{ allowAgo: false, placeholder: `Change ${e.shown} ${rangeText(e)} to…`, verb: "change", newWord: "New: " },
	).open();
}

/**
 * Rename a path, or merge it into one you have: an omni-style picker of your paths (type a new name, or
 * pick one to merge into), then a yes/no that says how many entries change. Children move with it.
 * Lines in the notes keep their text; the old name is kept as an old name of the new one.
 */
export function renamePath(plugin: HoursPlugin, from: string, after?: () => void): void {
	new PathPicker(
		plugin.app,
		plugin,
		(r) => void renameTo(plugin, from, r.path).then((done) => done && after?.()),
		{ allowAgo: false, placeholder: `Rename ${from} to…`, verb: "rename", newWord: "Rename to ", exact: true },
	).open();
}

async function renameTo(plugin: HoursPlugin, from: string, to: string): Promise<boolean> {
	const store = plugin.store;
	if (!to || to === from) return false;
	const today = store.today();
	const days = await store.days(addDays(today, -13), today);
	const caseOnly = keyOf(to) === keyOf(from);
	// Only the capitals change: count the entries spelled another way, not the ones already right.
	const hit = (p: string) => isUnder(p, from) && !(caseOnly && (p === to || p.startsWith(to + "/")));
	const n = days.reduce((c, d) => c + d.entries.filter((e) => hit(e.shown)).length, 0);
	const merge = !caseOnly && store.knownPaths().some((p) => keyOf(p) === keyOf(to));
	const entries = `${n} ${n === 1 ? "entry" : "entries"}`;
	const ok = await confirm(plugin.app, {
		title: merge ? `Merge ${from} into ${to}?` : `Rename ${from} to ${to}?`,
		body: [
			`Change ${entries} from ${from} to ${to}? That is the last two weeks; older entries change too, and paths under ${from} move with it.`,
			...(merge ? [`${to} exists already. From now on the two are one path.`] : []),
			"The lines in your notes keep the text they have; it counts as the new name.",
		],
		ok: merge ? "Merge" : "Rename",
	});
	if (ok !== "ok") return false;
	await store.rename(from, to);
	// Today's totals use the new name at once.
	await store.updateTotals([today]).catch(() => undefined);
	plugin.changed();
	new Notice(merge ? `Merged ${from} into ${to}.` : `Renamed ${from} to ${to}.`);
	return true;
}

/** The fixes for two entries that claim the same minutes, as on the phone: keep one whole, or join them. */
export function overlapMenu(plugin: HoursPlugin, o: Overlap, at: { x: number; y: number }): Menu {
	const m = new Menu();
	const keep = (k: DayEntry, other: DayEntry) => {
		const words = keepTrims(k, other).map(trimWords).join(", ");
		m.addItem((i) => i.setTitle(`Keep ${k.shown}${words ? `: ${words}` : ""}`).setIcon("shield-check").onClick(() => void plugin.keepOverlap(k, other)));
	};
	const join = () => m.addItem((i) => i.setTitle(samePath(o) ? `Join into one ${o.a.shown}` : `Join into ${joinOf(o.a, o.b).keep.shown}`).setIcon("merge").onClick(() => void plugin.joinOverlap(o.a, o.b)));
	// The same path twice is one stretch tracked twice: Join first.
	if (samePath(o)) join();
	keep(o.a, o.b);
	keep(o.b, o.a);
	if (!samePath(o)) join();
	m.addSeparator();
	m.addItem((i) => i.setTitle(`Edit ${o.a.shown}…`).setIcon("pencil").onClick(() => editEntry(plugin, o.a)));
	m.addItem((i) => i.setTitle(`Edit ${o.b.shown}…`).setIcon("pencil").onClick(() => editEntry(plugin, o.b)));
	m.showAtPosition(at);
	return m;
}

/** A day heading's menu: open the day's note, or add a block you forgot. */
export function dayMenu(plugin: HoursPlugin, date: string, at: { x: number; y: number }): Menu {
	const m = new Menu();
	m.addItem((i) => i.setTitle("Add entry…").setIcon("plus").onClick(() => void plugin.addEntry(date)));
	m.addItem((i) => i.setTitle("Open note").setIcon("file-text").onClick(() => void plugin.openDayNote(date)));
	m.showAtPosition(at);
	return m;
}

/**
 * The path part of a menu, the same order everywhere (see pathMenuItems): Start, Show, Colour, Goal, Rename,
 * Archive. `show` replaces Show in Review (Review passes its own "Show in diary").
 */
export function addPathItems(
	m: Menu,
	plugin: HoursPlugin,
	path: string,
	at: { x: number; y: number },
	o: { start?: () => void; show?: () => void; back?: HTMLElement | null } = {},
): void {
	const row = plugin.store.row(path);
	const off = isOffPath(path, plugin.store.rowMap());
	const go: Record<PathAction, () => void> = {
		start: () => o.start?.(),
		show: () => (o.show ? o.show() : void plugin.reviewPath(path)),
		colour: () => pathColourMenu(plugin, path, at, o.back),
		goal: () => void plugin.setGoal(path),
		rename: () => renamePath(plugin, path),
		archive: () => void plugin.archivePath(path, !row.archived),
		offClock: () => void plugin.setOffClock(path, !off),
		countsFor: () => void plugin.setCountsFor(path),
		rate: () => void plugin.setRate(path),
		alongside: () => void plugin.setRowFlag(path, "alongside", !row.alongside),
		ask: () => void plugin.setRowFlag(path, "ask", !row.ask),
		aim: () => void setAim(plugin, path),
		dailyTask: () => void addDailyTask(plugin, path),
		steps: () => void addStep(plugin, path),
		funnel: () => void editFunnel(plugin, path),
	};
	const setup = { countsFor: row.countsFor ?? [], rate: row.rate ?? null, alongside: !!row.alongside, ask: !!row.ask };
	for (const it of pathMenuItems({ start: !!o.start, inReview: !!o.show, hasGoal: !!row.goal, archived: row.archived, offClock: off, setup, aim: aimOf(plugin.store.aims, path)?.name ?? "", funnel: readSteps(plugin.store.sharedText).get(keyOf(path)) ?? [] }))
		m.addItem((i) => {
			i.setTitle(it.title).setIcon(it.icon).onClick(go[it.id]);
			if (it.checked !== undefined) i.setChecked(it.checked);
		});
}

/** A path's menu (a Recent row): start it, see it, change it. `onStart` runs just before it starts. */
export function pathMenu(plugin: HoursPlugin, path: string, at: { x: number; y: number }, back?: HTMLElement | null, onStart?: () => void): Menu {
	const m = new Menu();
	addPathItems(m, plugin, path, at, {
		back,
		start: () => {
			onStart?.();
			void plugin.startPath(path, 0, { undo: true });
		},
	});
	m.showAtPosition(at);
	return m;
}

/**
 * "1 line could not be read." as a row you can use: each line shown, and a click (or Enter) opens the note
 * at that line, to fix it there.
 */
export function badLinesRow(parent: HTMLElement, plugin: HoursPlugin, date: string, count: number): void {
	const box = parent.createDiv({ cls: "hours-bad-box" });
	const head = box.createDiv({ cls: "hours-bad", text: count === 1 ? "1 line could not be read:" : `${count} lines could not be read:` });
	void plugin.store.badLines(date).then((lines) => {
		if (!lines.length) {
			head.setText(count === 1 ? "1 line could not be read." : `${count} lines could not be read.`);
			return;
		}
		for (const b of lines) {
			const row = box.createDiv({ cls: "tree-item-self is-clickable hours-bad-line" });
			row.createSpan({ cls: "hours-bad-text", text: b.text.trim() });
			row.createSpan({ cls: "tree-item-flair", text: "Fix" });
			// A git conflict with the person's own text in it: Hours merges only its own lines, so say what to do.
			const go = b.conflict
				? () => {
						new Notice("A sync conflict from git, with your own text in it. Hours merges its own lines by itself but leaves your writing to you: keep the side you want, then delete the <<<<<<<, ======= and >>>>>>> lines.", 12000);
						void openAtLine(plugin, b.path, b.line);
					}
				: () => void openAtLine(plugin, b.path, b.line);
			clickable(row, b.conflict ? `Open ${b.path} at line ${b.line + 1}: a sync conflict to settle` : `Open ${b.path} at line ${b.line + 1} to fix: ${b.text.trim()}`, go);
			row.setAttr("title", `${b.path}, line ${b.line + 1}`);
		}
	});
}

/** Opens the note an entry's line is in, with that line selected. */
export async function openEntry(plugin: HoursPlugin, e: DayEntry): Promise<void> {
	const own = plugin.store.sourceFor(e.date).path;
	for (const path of [own, WAITING_PATH]) {
		const f = plugin.app.vault.getFileByPath(path);
		if (!f) continue;
		const line = (await plugin.app.vault.cachedRead(f)).split("\n").findIndex((l) => l.includes(`^${e.id}`));
		if (line >= 0) return openAtLine(plugin, path, line);
	}
	await plugin.openDayNote(e.date);
}

export async function openAtLine(plugin: HoursPlugin, path: string, line: number): Promise<void> {
	const file = plugin.app.vault.getFileByPath(path);
	if (!file) {
		new Notice(`${path} is not there.`);
		return;
	}
	// In the editor, with the line selected, so it can be fixed at once.
	const text = (await plugin.app.vault.cachedRead(file)).split("\n")[line] ?? "";
	await plugin.app.workspace.getLeaf(false).openFile(file, {
		active: true,
		state: { mode: "source" },
		eState: { line, cursor: { from: { line, ch: 0 }, to: { line, ch: text.replace(/\r$/, "").length } } },
	});
}

export function clickable(el: HTMLElement, label: string, go: () => void): void {
	el.addClass("is-clickable");
	// A click opens it: Sidebar Jump stops on it as one row and Enter clicks it, not the first link inside.
	el.setAttrs({ tabindex: "0", role: "button", "aria-label": label, "data-sidebar-jump-row": "", "data-sidebar-jump-open": "" });
	el.addEventListener("click", go);
	el.addEventListener("keydown", (ev) => {
		if ((ev.key === "Enter" || ev.key === " ") && ev.target === el) {
			ev.preventDefault();
			go();
		}
	});
}

/** The running entry is the row Sidebar Jump starts on. */
const currentAttr = (e: DayEntry): Record<string, string> => (e.running ? { "data-sidebar-jump-current": "" } : {});

export function entryRow(parent: HTMLElement, e: DayEntry, plugin: HoursPlugin, o: RowOptions = {}): HTMLElement {
	const store = plugin.store;
	const scale = store.shared.rating;
	const item = parent.createDiv({ cls: "tree-item hours-entry" + (e.running ? " is-running" : "") });
	// The key lets a panel that redraws put the keyboard back on this row; Sidebar Jump finds it by its path.
	const self = item.createDiv({ cls: "tree-item-self hours-entry-self", attr: { "data-hours-focus": `entry-${e.date}-${e.id}`, "data-sidebar-jump-row": "", "data-sidebar-jump-label": e.shown, ...currentAttr(e) } });
	const inner = self.createDiv({ cls: "tree-item-inner hours-entry-inner" });
	const line = inner.createDiv({ cls: "hours-entry-line" });
	line.createSpan({ cls: "hours-entry-time", text: rangeText(e) });
	dot(line, e.shown, store.rowMap());
	pathText(line, e.shown);
	ratingMark(line, e.rating, scale);
	if (e.note) noteInto(plugin, inner.createDiv({ cls: "hours-entry-note" }), e.note, o);
	// The minutes: Obsidian's flair (the count in Backlinks), level with the first line.
	line.createSpan({ cls: "tree-item-flair hours-entry-min", text: duration(e.min) });
	if (o.mark?.length) markWords(line, o.mark);
	clickable(self, `Edit ${e.shown} ${rangeText(e)}`, () => editEntry(plugin, e));
	pickable(plugin, self, e);
	return item;
}

/** The pane a row is in, for picking many rows (select.ts). */
const paneOf = (el: HTMLElement) => el.closest<HTMLElement>(".hours-today, .hours-review, .hours-block");

/** An entry row that can be one of many picked: its menu acts on all the picked rows when it is one of them. */
function pickable(plugin: HoursPlugin, row: HTMLElement, e: DayEntry): void {
	plugin.selection.wire(row, e, () => paneOf(row));
	onMenu(row, (at) => (plugin.selection.size > 1 && plugin.selection.has(e) ? bulkMenu(plugin, at) : entryMenu(plugin, e, at)));
}

/** Right-click, or a long press on a touch screen, opens a menu at that spot. */
export function onMenu(el: HTMLElement, show: (at: { x: number; y: number }) => Menu | void): void {
	let held = 0;
	el.addEventListener("contextmenu", (ev) => {
		ev.preventDefault();
		ev.stopPropagation();
		// The phone's own long press can follow ours.
		if (Date.now() - held < 800) return;
		show({ x: ev.clientX, y: ev.clientY });
	});
	let timer = 0;
	let from: { x: number; y: number } | null = null;
	el.addEventListener("touchstart", (ev) => {
		const t = ev.touches[0];
		if (!t || ev.touches.length > 1) return;
		from = { x: t.clientX, y: t.clientY };
		window.clearTimeout(timer);
		timer = window.setTimeout(() => {
			held = Date.now();
			if (from) show(from);
		}, 500);
	}, { passive: true });
	el.addEventListener("touchmove", (ev) => {
		const t = ev.touches[0];
		if (from && t && Math.hypot(t.clientX - from.x, t.clientY - from.y) > 10) window.clearTimeout(timer);
	}, { passive: true });
	el.addEventListener("touchend", (ev) => {
		window.clearTimeout(timer);
		// The tap that ended a long press does not also open the edit box.
		if (Date.now() - held < 800) ev.preventDefault();
	});
	el.addEventListener("touchcancel", () => window.clearTimeout(timer));
	// The Menu key or Shift+F10, as on a file in the File explorer.
	el.addEventListener("keydown", (ev) => {
		if (ev.target !== el || !(ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10"))) return;
		ev.preventDefault();
		const r = el.getBoundingClientRect();
		// Opened from the keyboard: the keyboard comes back to the row when the menu closes.
		show({ x: r.left + Math.min(40, r.width / 2), y: r.bottom })?.onHide(() => {
			// After Obsidian has put focus back where it wants it.
			window.setTimeout(() => {
				if (el.isConnected && !el.doc.querySelector(".modal-container")) el.focus();
			}, 50);
		});
	});
	el.addEventListener("click", (ev) => {
		if (Date.now() - held < 800) {
			ev.stopImmediatePropagation();
			ev.preventDefault();
		}
	}, { capture: true });
}

/** A row's menu: edit, rate, tags, copy the line, delete. */
export function entryMenu(plugin: HoursPlugin, e: DayEntry, at: { x: number; y: number }): Menu {
	const scale = plugin.store.shared.rating;
	const m = new Menu();
	m.addItem((i) => i.setTitle("Edit…").setIcon("pencil").onClick(() => editEntry(plugin, e)));
	m.addItem((i) => i.setTitle("Open note").setIcon("file-text").onClick(() => void openEntry(plugin, e)));
	m.addSeparator();
	m.addItem((i) => i.setTitle("Change path…").setIcon("folder-input").onClick(() => changePath(plugin, e)));
	addPathItems(m, plugin, e.shown, at);
	if (scale !== "off") {
		m.addSeparator();
		const now = choiceFor(e.rating, scale);
		for (const [value, label, ic] of ratingChoices(scale))
			m.addItem((i) =>
				i
					.setTitle(scale === "stars" ? `★${label}` : label)
					.setIcon(ic)
					.setChecked(now === value)
					.onClick(() => void plugin.rate(e, now === value ? null : value)),
			);
	}
	m.addSeparator();
	m.addItem((i) => i.setTitle("Tags…").setIcon("tags").onClick(() => new TagsModal(plugin.app, plugin, e).open()));
	m.addItem((i) =>
		i
			.setTitle("Copy line")
			.setIcon("copy")
			.onClick(() => {
				void navigator.clipboard.writeText(formatLine(e)).then(() => new Notice("Line copied."));
			}),
	);
	m.addSeparator();
	m.addItem((i) =>
		i
			.setTitle("Delete")
			.setIcon("trash-2")
			.setWarning(true)
			.onClick(() => void plugin.deleteEntry(e)),
	);
	m.showAtPosition(at);
	return m;
}

/** An entry's note: markdown (links, tags as tags) when a component is given, else text with tags. */
function noteInto(plugin: HoursPlugin, n: HTMLElement, note: string, o: RowOptions): void {
	if (o.markdown) {
		void MarkdownRenderer.render(plugin.app, note, n, o.markdown.sourcePath, o.markdown.component).then(() => {
			// A one-line note renders as a paragraph; keep it inline.
			const p = n.querySelector("p");
			if (p && n.childElementCount === 1) p.replaceWith(...Array.from(p.childNodes));
			if (o.mark?.length) markWords(n, o.mark);
			wireTags(plugin.app, n);
			wireLinks(plugin, n, o.markdown?.sourcePath ?? "");
			paintTags(plugin, n);
			// Clicking a link opens it, not the edit box.
			n.querySelectorAll("a").forEach((a) => a.addEventListener("click", (ev) => ev.stopPropagation()));
		});
	} else plainNote(plugin, n, note);
}

/**
 * Makes [[links]] in a rendered note open their note the way a note's own links do (Ctrl or Cmd: a new
 * tab), so Backlinks, Recent files and Last Edited see it. Outside a note Obsidian leaves them dead.
 */
function wireLinks(plugin: HoursPlugin, el: HTMLElement, sourcePath: string): void {
	el.querySelectorAll<HTMLAnchorElement>("a.internal-link").forEach((a) => {
		a.addEventListener("click", (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
			const to = a.getAttr("data-href") ?? a.getAttr("href") ?? a.getText();
			if (to) void plugin.app.workspace.openLinkText(to, sourcePath, Keymap.isModEvent(ev));
		});
	});
}

/** A cell of a Bases-style table row (.bases-td > .bases-table-cell). */
export function tableCell(tr: HTMLElement, key: string): HTMLElement {
	return tr.createDiv({ cls: "bases-td", attr: { "data-property": `hours.${key}` } }).createDiv({ cls: `bases-table-cell hours-cell-${key}` });
}

/**
 * A row of a Bases table (.bases-tr) for an entry: time, path, note, how it went, minutes. It is also a
 * tree-item-self, so arrow keys and Sidebar Jump stop on it. Click edits; right-click opens the menu.
 */
export function entryTableRow(parent: HTMLElement, e: DayEntry, plugin: HoursPlugin, o: RowOptions = {}): HTMLElement {
	const store = plugin.store;
	const tr = parent.createDiv({ cls: "bases-tr tree-item-self hours-tr hours-entry" + (e.running ? " is-running" : ""), attr: { "data-hours-focus": `entry-${e.date}-${e.id}`, "data-sidebar-jump-label": e.shown, ...currentAttr(e) } });
	tableCell(tr, "time").setText(rangeText(e));
	const path = tableCell(tr, "path");
	dot(path, e.shown, store.rowMap());
	pathText(path, e.shown);
	const note = tableCell(tr, "note");
	if (e.note) noteInto(plugin, note.createSpan({ cls: "hours-entry-note" }), e.note, o);
	ratingMark(tableCell(tr, "rating"), e.rating, store.shared.rating);
	tableCell(tr, "min").createSpan({ cls: "hours-entry-min", text: duration(e.min) });
	if (o.mark?.length) {
		markWords(path, o.mark);
	}
	clickable(tr, `Edit ${e.shown} ${rangeText(e)}`, () => editEntry(plugin, e));
	pickable(plugin, tr, e);
	return tr;
}

/** A gap as a Bases table row: time, how long, Fill. Click fills it. */
export function gapTableRow(parent: HTMLElement, date: string, g: Gap, plugin: HoursPlugin): HTMLElement {
	const tr = parent.createDiv({ cls: "bases-tr tree-item-self hours-tr hours-gap", attr: { "data-hours-focus": `gap-${date}-${g.start}` } });
	tableCell(tr, "time").setText(`${hhmm(g.start)} – ${hhmm(g.end)}`);
	tableCell(tr, "gap").setText(`Not tracked · ${duration(g.end - g.start)}`);
	tableCell(tr, "fill").createSpan({ cls: "hours-gap-fill", text: "Fill" });
	clickable(tr, `Fill ${hhmm(g.start)} to ${hhmm(g.end)}`, () => fillGap(plugin, date, g));
	return tr;
}

/** A note as text, with its #tags as tags that open search. */
function plainNote(plugin: HoursPlugin, el: HTMLElement, note: string): void {
	const tags = new Set(tagsOf(note).map((t) => t.toLowerCase()));
	for (const part of note.split(/(\s+)/)) {
		const t = part.startsWith("#") ? part.slice(1).replace(/\/+$/, "") : "";
		if (t && tags.has(t.toLowerCase())) {
			const a = el.createEl("a", { cls: "tag", text: part, href: part });
			a.addEventListener("click", (ev) => {
				ev.preventDefault();
				ev.stopPropagation();
				searchTag(plugin.app, t);
			});
		} else el.appendText(part);
	}
	paintTags(plugin, el);
}

export function gapRow(parent: HTMLElement, date: string, g: Gap, plugin: HoursPlugin): HTMLElement {
	const item = parent.createDiv({ cls: "tree-item hours-gap" });
	const self = item.createDiv({ cls: "tree-item-self hours-gap-self", attr: { "data-hours-focus": `gap-${date}-${g.start}`, "data-sidebar-jump-row": "", "data-sidebar-jump-label": `Not tracked ${hhmm(g.start)}` } });
	const inner = self.createDiv({ cls: "tree-item-inner hours-entry-line" });
	inner.createSpan({ cls: "hours-entry-time", text: `${hhmm(g.start)} – ${hhmm(g.end)}` });
	inner.createSpan({ cls: "hours-gap-text", text: `Not tracked · ${duration(g.end - g.start)}` });
	self.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair hours-gap-fill", text: "Fill" });
	clickable(self, `Fill ${hhmm(g.start)} to ${hhmm(g.end)}`, () => fillGap(plugin, date, g));
	return item;
}

/** Wraps matches of words in text nodes with the search highlight. */
function markWords(root: HTMLElement, words: string[]): void {
	const ws = words.map((w) => w.toLowerCase()).filter(Boolean);
	if (!ws.length) return;
	const walker = activeDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const nodes: Text[] = [];
	while (walker.nextNode()) nodes.push(walker.currentNode as Text);
	for (const t of nodes) {
		const text = t.data;
		const low = text.toLowerCase();
		const hits: [number, number][] = [];
		for (const w of ws) {
			let i = low.indexOf(w);
			while (i >= 0) {
				hits.push([i, i + w.length]);
				i = low.indexOf(w, i + w.length);
			}
		}
		if (!hits.length) continue;
		hits.sort((a, b) => a[0] - b[0]);
		const frag = activeDocument.createDocumentFragment();
		let at = 0;
		for (const [s, e] of hits) {
			if (s < at) continue;
			frag.append(text.slice(at, s));
			frag.createSpan({ cls: "search-result-file-matched-text", text: text.slice(s, e) });
			at = e;
		}
		frag.append(text.slice(at));
		t.replaceWith(frag);
	}
}

export interface SectionOptions {
	/** Text at the end of the row, the way Search shows a file's match count. */
	flair?: string;
	/** Extra classes on the tree item and on its row (core Search's look: "search-result" / "search-result-file-title"). */
	itemCls?: string;
	selfCls?: string;
	/** Right-click (or long press) on the heading. */
	menu?: (at: { x: number; y: number }) => Menu | void;
}

/**
 * A folding section, the way Backlinks shows "Linked mentions" and Search a file: a tree row with the
 * collapse arrow, rows underneath. `collapsed` holds the keys folded shut, so a redraw keeps them. Returns
 * where its rows go.
 */
export function section(parent: HTMLElement, key: string, title: string, collapsed: Set<string>, o: SectionOptions = {}): HTMLElement {
	const shut = collapsed.has(key);
	const item = parent.createDiv({ cls: `tree-item hours-section${o.itemCls ? " " + o.itemCls : ""}${shut ? " is-collapsed" : ""}`, attr: { "data-sidebar-jump-group-box": "" } });
	const self = item.createDiv({ cls: `tree-item-self is-clickable mod-collapsible hours-section-title${o.selfCls ? " " + o.selfCls : ""}`, attr: { role: "button", tabindex: "0", "aria-expanded": String(!shut), "data-hours-focus": `section-${key}`, "data-sidebar-jump-group": "", "data-sidebar-jump-row": "", "data-sidebar-jump-label": title } });
	const arrow = self.createDiv({ cls: "tree-item-icon collapse-icon" + (shut ? " is-collapsed" : "") });
	setIcon(arrow, "right-triangle");
	self.createDiv({ cls: "tree-item-inner", text: title });
	if (o.flair) self.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: o.flair });
	const kids = item.createDiv({ cls: "tree-item-children" });
	kids.toggle(!shut);
	const flip = () => {
		const nowShut = !collapsed.has(key);
		if (nowShut) collapsed.add(key);
		else collapsed.delete(key);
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
	if (o.menu) onMenu(self, o.menu);
	return kids;
}

/**
 * Keys like the File explorer's: up and down move between rows, left folds a section (or goes to it),
 * right opens it. Typing in a box is left alone.
 */
export function rowKeys(body: HTMLElement, ev: KeyboardEvent): void {
	const t = ev.target as HTMLElement;
	if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
	// A row of choices ("How was it?") is one stop, on its chosen (or first) choice.
	const faces = t.closest<HTMLElement>(".hours-ask-faces");
	const row = faces ? t : t.closest<HTMLElement>(".tree-item-self");
	if (!row || !body.contains(row) || row.hasClass("hours-now-note-row")) return;
	const stops = body.querySelectorAll<HTMLElement>(".tree-item-self[tabindex], .hours-ask-faces");
	const rows = Array.from(stops)
		.map((r) => (r.hasClass("hours-ask-faces") ? (r === faces ? t : (r.querySelector<HTMLElement>(".is-active") ?? r.querySelector<HTMLElement>("button"))) : r))
		.filter((r): r is HTMLElement => !!r && r.isShown() && !r.closest("[inert]"));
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
