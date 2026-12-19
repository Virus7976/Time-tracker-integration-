/** An entry row and a gap row, the same in the panel, the code block and Review. */
import { MarkdownRenderer, setIcon, type Component } from "obsidian";
import type { DayEntry, Gap } from "./core/day";
import { duration, hhmm } from "./core/time";
import { EntryModal } from "./edit";
import { PathPicker } from "./picker";
import { dot, pathText, rangeText, ratingChoices, ratingMark } from "./render";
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
	const row = parent.createDiv({ cls: "hours-entry" + (e.running ? " is-running" : "") });
	const line = row.createDiv({ cls: "hours-entry-line" });
	line.createSpan({ cls: "hours-entry-time", text: rangeText(e) });
	dot(line, e.shown, store.rowMap());
	pathText(line, e.shown);
	ratingMark(line, e.rating, scale);
	const faces = o.rate && e.rating === null && !e.running && scale !== "off" ? line.createDiv({ cls: "hours-entry-rate" }) : null;
	line.createSpan({ cls: "hours-entry-min", text: duration(e.min) });
	if (e.note) {
		const n = row.createDiv({ cls: "hours-entry-note" });
		if (o.markdown) {
			void MarkdownRenderer.render(plugin.app, e.note, n, o.markdown.sourcePath, o.markdown.component).then(() => {
				// A one-line note renders as a paragraph; keep it inline.
				const p = n.querySelector("p");
				if (p && n.childElementCount === 1) p.replaceWith(...Array.from(p.childNodes));
				if (o.mark?.length) markWords(n, o.mark);
				// Clicking a link opens it, not the edit box.
				n.querySelectorAll("a").forEach((a) => a.addEventListener("click", (ev) => ev.stopPropagation()));
			});
		} else n.setText(e.note);
	}
	if (faces) {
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
	if (o.mark?.length) markWords(line, o.mark);
	clickable(row, `Edit ${e.shown} ${rangeText(e)}`, () => editEntry(plugin, e));
	return row;
}

export function gapRow(parent: HTMLElement, date: string, g: Gap, plugin: HoursPlugin): HTMLElement {
	const row = parent.createDiv({ cls: "hours-gap" });
	row.createSpan({ cls: "hours-entry-time", text: `${hhmm(g.start)} – ${hhmm(g.end)}` });
	row.createSpan({ cls: "hours-gap-text", text: `Not tracked · ${duration(g.end - g.start)}` });
	row.createSpan({ cls: "hours-gap-fill", text: "Fill" });
	clickable(row, `Fill ${hhmm(g.start)} to ${hhmm(g.end)}`, () => fillGap(plugin, date, g));
	return row;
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
