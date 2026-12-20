/** An entry row and a gap row (Obsidian tree items), the same in the panel, the code block and Review. */
import { MarkdownRenderer, Menu, Notice, setIcon, type Component } from "obsidian";
import type { DayEntry, Gap } from "./core/day";
import { formatLine } from "./core/line";
import { tagsOf } from "./core/tags";
import { duration, hhmm } from "./core/time";
import { EntryModal } from "./edit";
import { PathPicker } from "./picker";
import { choiceFor, dot, pathText, rangeText, ratingChoices, ratingMark } from "./render";
import { searchTag, TagsModal, wireTags } from "./tags";
import { confirm } from "./ui";
import type HoursPlugin from "./main";

export interface RowOptions {
	/** Show one-tap rating buttons on finished, unrated entries. */
	rate?: boolean;
	/** Render the note as markdown (links, tags) inside this component; plain text when absent. */
	markdown?: { component: Component; sourcePath: string };
	/** Highlight these words in the note and path. */
	mark?: string[];
}

export function editEntry(plugin: HoursPlugin, e: DayEntry): void {
	new EntryModal(plugin.app, plugin, e).open();
}

export function fillGap(plugin: HoursPlugin, date: string, g: Gap): void {
	new PathPicker(
		plugin.app,
		plugin,
		(r) => new EntryModal(plugin.app, plugin, null, { date, start: g.start, end: g.end, path: r.path, rating: null, note: "" }).open(),
		{ allowAgo: false, placeholder: `What were you doing ${hhmm(g.start)} – ${hhmm(g.end)}?` },
	).open();
}

function clickable(el: HTMLElement, label: string, go: () => void): void {
	el.addClass("is-clickable");
	el.setAttrs({ tabindex: "0", role: "button", "aria-label": label });
	el.addEventListener("click", go);
	el.addEventListener("keydown", (ev) => {
		if ((ev.key === "Enter" || ev.key === " ") && ev.target === el) {
			ev.preventDefault();
			go();
		}
	});
}

export function entryRow(parent: HTMLElement, e: DayEntry, plugin: HoursPlugin, o: RowOptions = {}): HTMLElement {
	const store = plugin.store;
	const scale = store.shared.rating;
	const item = parent.createDiv({ cls: "tree-item hours-entry" + (e.running ? " is-running" : "") });
	// The key lets a panel that redraws put the keyboard back on this row.
	const self = item.createDiv({ cls: "tree-item-self hours-entry-self", attr: { "data-hours-focus": `entry-${e.date}-${e.id}` } });
	const inner = self.createDiv({ cls: "tree-item-inner hours-entry-inner" });
	const line = inner.createDiv({ cls: "hours-entry-line" });
	line.createSpan({ cls: "hours-entry-time", text: rangeText(e) });
	dot(line, e.shown, store.rowMap());
	pathText(line, e.shown);
	ratingMark(line, e.rating, scale);
	if (e.note) {
		const n = inner.createDiv({ cls: "hours-entry-note" });
		if (o.markdown) {
			void MarkdownRenderer.render(plugin.app, e.note, n, o.markdown.sourcePath, o.markdown.component).then(() => {
				// A one-line note renders as a paragraph; keep it inline.
				const p = n.querySelector("p");
				if (p && n.childElementCount === 1) p.replaceWith(...Array.from(p.childNodes));
				if (o.mark?.length) markWords(n, o.mark);
				wireTags(plugin.app, n);
				// Clicking a link opens it, not the edit box.
				n.querySelectorAll("a").forEach((a) => a.addEventListener("click", (ev) => ev.stopPropagation()));
			});
		} else plainNote(plugin, n, e.note);
	}
	if (o.rate && e.rating === null && !e.running && scale !== "off") {
		const faces = line.createDiv({ cls: "hours-entry-rate" });
		for (const [value, label, ic] of ratingChoices(scale)) {
			const f = faces.createDiv({ cls: "clickable-icon", attr: { "aria-label": label, role: "button", tabindex: "0" } });
			setIcon(f, ic);
			if (scale === "stars") f.createSpan({ text: label });
			const go = (ev: Event) => {
				ev.stopPropagation();
				void plugin.rate(e, value);
			};
			f.addEventListener("click", go);
			f.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") go(ev);
			});
		}
	}
	// The minutes: Obsidian's flair (the count in Backlinks), level with the first line.
	line.createSpan({ cls: "tree-item-flair hours-entry-min", text: duration(e.min) });
	if (o.mark?.length) markWords(line, o.mark);
	clickable(self, `Edit ${e.shown} ${rangeText(e)}`, () => editEntry(plugin, e));
	onMenu(self, (at) => entryMenu(plugin, e, at));
	return item;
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
			.onClick(async () => {
				const ok = await confirm(plugin.app, { title: "Delete entry?", body: `${e.shown} · ${rangeText(e)} · ${duration(e.min)}`, ok: "Delete", warning: true });
				if (ok !== "ok") return;
				await plugin.store.remove(e.date, e.id);
				plugin.changed();
			}),
	);
	m.showAtPosition(at);
	return m;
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
}

export function gapRow(parent: HTMLElement, date: string, g: Gap, plugin: HoursPlugin): HTMLElement {
	const item = parent.createDiv({ cls: "tree-item hours-gap" });
	const self = item.createDiv({ cls: "tree-item-self hours-gap-self", attr: { "data-hours-focus": `gap-${date}-${g.start}` } });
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
