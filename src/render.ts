/** Pieces the side panel, the code block and Review all draw: the day bar, rows, ratings, totals. */
import { setIcon, setTooltip } from "obsidian";
import type { Day, DayEntry, Gap } from "./core/day";
import { dragPlan, snapMinute, type Edge } from "./core/drag";
import { isOffEntry } from "./core/offClock";
import { colourOf, leafOf, parentOf, segments, type PathRow } from "./core/paths";
import type { RatingScale } from "./core/shared";
import { DAY, daysBetween, duration, roundTo, shownTime } from "./core/time";

/** Obsidian's palette, for paths with no colour of their own (picked by the top segment). */
const PALETTE = ["blue", "green", "orange", "purple", "cyan", "pink", "yellow", "red"];

function hash(s: string): number {
	let h = 0;
	for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
	return Math.abs(h);
}

/** Sets a path's colour on an element as --hours-c (a hex, or the theme's palette colour). */
export function paintPath(el: HTMLElement, path: string, rows: Map<string, PathRow>): void {
	const own = colourOf(path, rows);
	if (own) {
		el.setCssProps({ "--hours-c": own });
		return;
	}
	const top = segments(path)[0] ?? "";
	const depth = Math.max(0, segments(path).length - 1);
	el.setCssProps({ "--hours-c": `rgba(var(--color-${PALETTE[hash(top.toLowerCase()) % PALETTE.length]}-rgb), ${Math.max(0.45, 1 - depth * 0.18)})` });
}

/** The colour a path shows in, as a hex (for a colour picker's starting value). */
export function shownHex(path: string, rows: Map<string, PathRow>): string {
	const probe = activeDocument.body.createSpan({ cls: "hours-probe" });
	paintPath(probe, path, rows);
	const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(probe.win.getComputedStyle(probe).color);
	probe.remove();
	if (!m) return "#888888";
	return "#" + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
}

export function dot(parent: HTMLElement, path: string, rows: Map<string, PathRow>): HTMLElement {
	const d = parent.createSpan({ cls: "hours-dot" });
	paintPath(d, path, rows);
	return d;
}

/** "School/Math/" muted and "Homework" plain. */
export function pathText(parent: HTMLElement, path: string, cls = "hours-path"): HTMLElement {
	const el = parent.createSpan({ cls });
	const up = parentOf(path);
	if (up) el.createSpan({ cls: "hours-path-up", text: up + "/" });
	el.createSpan({ cls: "hours-path-leaf", text: leafOf(path) });
	return el;
}

const FACES: Record<string, { icon: string; label: string }> = {
	bad: { icon: "frown", label: "Bad" },
	ok: { icon: "meh", label: "OK" },
	good: { icon: "smile", label: "Good" },
};

export function faceOf(r: number): "bad" | "ok" | "good" {
	return r <= 2 ? "bad" : r >= 4 ? "good" : "ok";
}

/** The choice a rating shows as: on faces, 1–2 is Bad (1), 3 OK, 4–5 Good (5). */
export function choiceFor(r: number | null, scale: RatingScale): number | null {
	if (r === null) return null;
	if (scale === "stars") return r;
	return { bad: 1, ok: 3, good: 5 }[faceOf(r)];
}

export function ratingLabel(r: number, scale: RatingScale): string {
	return scale === "stars" ? `★${r}` : FACES[faceOf(r)].label;
}

/** A small rating mark: a face, or stars. Nothing when unrated or ratings are off. */
export function ratingMark(parent: HTMLElement, r: number | null, scale: RatingScale): void {
	if (r === null || scale === "off") return;
	if (scale === "stars") {
		parent.createSpan({ cls: "hours-stars", text: `★${r}`, attr: { "aria-label": `${r} of 5` } });
		return;
	}
	const f = FACES[faceOf(r)];
	const s = parent.createSpan({ cls: `hours-face is-${faceOf(r)}`, attr: { "aria-label": f.label } });
	setIcon(s, f.icon);
}

/** The rating choices for the scale: [value, label, icon]. */
export function ratingChoices(scale: RatingScale): [number, string, string][] {
	if (scale === "stars") return [1, 2, 3, 4, 5].map((n) => [n, `${n}`, "star"]);
	return [[1, "Bad", "frown"], [3, "OK", "meh"], [5, "Good", "smile"]];
}

export function rangeText(e: DayEntry): string {
	if (e.running) return `${shownTime(e.start)} –`;
	const end = e.end ?? e.until;
	const days = Math.floor(end / DAY);
	return `${shownTime(e.start)} – ${shownTime(end)}${days > 0 ? `+${days}` : ""}`;
}

export interface BarOptions {
	rows: Map<string, PathRow>;
	onEntry?: (e: DayEntry) => void;
	onGap?: (g: Gap) => void;
	/** Draws hour marks under the bar. */
	ticks?: boolean;
	/** Entries to show faded (a tag filter is on and they do not have it). */
	dim?: (e: DayEntry) => boolean;
	/**
	 * Edges drag: an edge moved to a new minute. A shared edge moves the neighbour too (partner). Snaps to
	 * 5 minutes, Shift for 1, Esc puts it back.
	 */
	onDrag?: (e: DayEntry, edge: Edge, minute: number, partner: DayEntry | null) => void;
	/** Minutes after midnight now, when the day is today: a free end stops there. */
	nowMin?: number;
	/** Day starts at (`day-starts`): the bar runs from this minute to the same time the next day. */
	origin?: number;
}

/** The 24-hour bar: one block per entry, gaps left open (and clickable to fill). */
export function dayBar(parent: HTMLElement, day: Day, o: BarOptions): HTMLElement {
	const wrap = parent.createDiv({ cls: "hours-bar-wrap" });
	const bar = wrap.createDiv({ cls: "hours-bar", attr: { role: "img", "aria-label": `${duration(day.total)} tracked` } });
	const origin = o.origin ?? 0;
	const pct = (m: number) => `${(Math.max(0, Math.min(DAY, m - origin)) / DAY) * 100}%`;
	// An entry's minutes counted from the day's own midnight (one in the small hours of the next date goes past 1440).
	const at = (e: DayEntry) => daysBetween(day.date, e.date) * DAY;
	const blocks = new Map<string, HTMLElement>();
	const block = (e: DayEntry, s: number, t: number, own: boolean) => {
		if (t <= s) return;
		const b = bar.createDiv({ cls: "hours-bar-block" + (e.running ? " is-running" : "") + (o.dim?.(e) ? " is-dim" : "") + (isOffEntry(e, o.rows) ? " is-off" : "") });
		b.setCssStyles({ left: pct(s), width: pct(t - s) });
		paintPath(b, e.shown, o.rows);
		setTooltip(b, `${e.shown} · ${rangeText(e)} · ${duration(e.min)}`);
		if (o.onEntry) {
			b.addClass("is-clickable");
			b.addEventListener("click", () => o.onEntry!(e));
		}
		if (own) blocks.set(e.id, b);
	};
	if (origin > 0) {
		for (const e of day.spill) block(e, origin, e.until + at(e), false);
		for (const e of day.entries) block(e, e.start + at(e), Math.min(origin + DAY, e.until + at(e)), true);
	} else {
		for (const e of day.spill) block(e, 0, e.until - daysBetween(e.date, day.date) * DAY, false);
		for (const e of day.entries) block(e, e.start, Math.min(DAY, e.until), true);
	}
	// Dragging edges works on calendar minutes: only with the day starting at midnight.
	if (o.onDrag && origin === 0) for (const e of day.entries) dragHandles(wrap, bar, day, e, blocks, o, pct);
	if (o.onGap)
		for (const g of day.gaps) {
			const b = bar.createDiv({ cls: "hours-bar-gap is-clickable" });
			b.setCssStyles({ left: pct(g.start), width: pct(g.end - g.start) });
			setTooltip(b, `Not tracked · ${shownTime(g.start)} – ${shownTime(g.end)}`);
			b.addEventListener("click", () => o.onGap!(g));
		}
	if (o.ticks !== false) {
		const t = wrap.createDiv({ cls: "hours-ticks" });
		for (const h of [0, 6, 12, 18, 24]) {
			const m = origin + h * 60;
			const s = t.createSpan({ text: String(Math.floor(m / 60) % 24 || (h === 24 && origin === 0 ? 24 : 0)).padStart(2, "0") });
			s.setCssStyles({ left: pct(m) });
		}
	}
	return wrap;
}

/**
 * The two edge handles of an entry's block. Dragging shows the time under the bar and moves the block (and a
 * neighbour that shares the edge) live; nothing is written until the pointer lets go.
 */
function dragHandles(wrap: HTMLElement, bar: HTMLElement, day: Day, e: DayEntry, blocks: Map<string, HTMLElement>, o: BarOptions, pct: (m: number) => string): void {
	const b = blocks.get(e.id);
	if (!b || o.dim?.(e)) return;
	for (const edge of ["start", "end"] as Edge[]) {
		if (!dragPlan(day, e, edge, o.nowMin ?? null)) continue;
		const h = b.createDiv({ cls: `hours-bar-handle is-${edge}`, attr: { "aria-hidden": "true" } });
		h.addEventListener("click", (ev) => ev.stopPropagation());
		h.addEventListener("pointerdown", (down) => {
			if (down.button !== 0) return;
			const plan = dragPlan(day, e, edge, o.nowMin ?? null);
			if (!plan) return;
			down.preventDefault();
			down.stopPropagation();
			h.setPointerCapture(down.pointerId);
			const rect = bar.getBoundingClientRect();
			const from = edge === "start" ? e.start : Math.min(DAY, e.until);
			const p = plan.partner, pb = p ? blocks.get(p.id) : undefined;
			const end = Math.min(DAY, e.until);
			const label = wrap.createDiv({ cls: "hours-bar-drag-label" });
			wrap.addClass("is-dragging");
			let at = from;
			const paint = (m: number) => {
				if (edge === "start") b.setCssStyles({ left: pct(m), width: pct(end - m) });
				else b.setCssStyles({ width: pct(m - e.start) });
				if (p && pb) {
					if (edge === "start") pb.setCssStyles({ width: pct(m - p.start) });
					else pb.setCssStyles({ left: pct(m), width: pct(Math.min(DAY, p.until) - m) });
				}
				label.setText(shownTime(m));
				label.setCssStyles({ left: pct(m) });
			};
			paint(from);
			const move = (ev: PointerEvent) => {
				at = snapMinute(((ev.clientX - rect.left) / Math.max(1, rect.width)) * DAY, plan, ev.shiftKey ? 1 : 5);
				paint(at);
			};
			const done = (keep: boolean) => {
				h.removeEventListener("pointermove", move);
				h.removeEventListener("pointerup", up);
				h.removeEventListener("pointercancel", cancel);
				h.doc.removeEventListener("keydown", esc, true);
				label.remove();
				wrap.removeClass("is-dragging");
				if (keep && at !== from) o.onDrag!(e, edge, at, p);
				else paint(from);
			};
			const up = () => done(true);
			const cancel = () => done(false);
			const esc = (ev: KeyboardEvent) => {
				if (ev.key !== "Escape") return;
				ev.preventDefault();
				ev.stopPropagation();
				done(false);
			};
			h.addEventListener("pointermove", move);
			h.addEventListener("pointerup", up);
			h.addEventListener("pointercancel", cancel);
			h.doc.addEventListener("keydown", esc, true);
		});
	}
}

/** Minutes rated good, OK and bad in a day (on any scale: 4–5 good, 3 OK, 1–2 bad). */
export function moodMinutes(entries: DayEntry[]): { good: number; ok: number; bad: number } {
	const m = { good: 0, ok: 0, bad: 0 };
	for (const e of entries) if (e.rating !== null) m[faceOf(e.rating)] += e.min;
	return m;
}

/**
 * "How it felt": a thin second line under the day bar, the same 24 hours, each rated entry in green (good),
 * grey (OK) or red (bad). Unrated time stays empty. Nothing is drawn when nothing is rated.
 */
export function moodBar(parent: HTMLElement, day: Day, o: { scale: RatingScale; onEntry?: (e: DayEntry) => void; dim?: (e: DayEntry) => boolean; legend?: boolean }): HTMLElement | null {
	if (o.scale === "off") return null;
	const rated = day.entries.filter((e) => e.rating !== null);
	if (!rated.length) return null;
	const m = moodMinutes(day.entries);
	// Inside a day bar's box: right under the bar, above its hour marks, so both lines share them.
	const ticks = parent.querySelector(":scope > .hours-ticks");
	const wrap = createDiv({ cls: "hours-mood-wrap" });
	parent.insertBefore(wrap, ticks);
	const bar = wrap.createDiv({ cls: "hours-bar hours-mood", attr: { role: "img", "aria-label": `How it felt: good ${duration(m.good)}, OK ${duration(m.ok)}, bad ${duration(m.bad)}` } });
	const pct = (x: number) => `${(Math.max(0, Math.min(DAY, x)) / DAY) * 100}%`;
	for (const e of rated) {
		const end = Math.min(DAY, e.until);
		if (end <= e.start) continue;
		const f = faceOf(e.rating!);
		const b = bar.createDiv({ cls: `hours-bar-block hours-mood-block is-${f}` + (o.dim?.(e) ? " is-dim" : "") });
		b.setCssStyles({ left: pct(e.start), width: pct(end - e.start) });
		setTooltip(b, `${ratingLabel(e.rating!, o.scale)} · ${e.shown} · ${rangeText(e)} · ${duration(e.min)}`);
		if (o.onEntry) {
			b.addClass("is-clickable");
			b.addEventListener("click", () => o.onEntry!(e));
		}
	}
	const summary = [m.good ? `Good ${duration(m.good)}` : "", m.ok ? `OK ${duration(m.ok)}` : "", m.bad ? `Bad ${duration(m.bad)}` : ""].filter(Boolean).join(" · ");
	setTooltip(wrap, `How it felt: ${summary}`);
	if (o.legend === false) return wrap;
	const legend = parent.createDiv({ cls: "hours-mood-legend" });
	const part = (cls: string, label: string, min: number) => {
		if (!min) return;
		const s = legend.createSpan({ cls: "hours-mood-part" });
		s.createSpan({ cls: `hours-mood-key is-${cls}` });
		s.createSpan({ text: `${label} ${duration(min)}` });
	};
	part("good", "Good", m.good);
	part("ok", "OK", m.ok);
	part("bad", "Bad", m.bad);
	return wrap;
}

export interface TotalsOptions {
	rows: Map<string, PathRow>;
	/** Round times to this many minutes (Review: `rounding` when `rounding-scope` covers it). */
	step?: number;
	/** Average rating per path key (sum, minutes), to show next to each. */
	ratings?: Map<string, { sum: number; min: number }>;
	scale: RatingScale;
	/** Paths start open to this depth (1 = only top paths shown). */
	open?: number;
	/** Only paths under this one. */
	under?: string;
	/** A path with nothing under it was clicked; right-click on any path. Gets the full path. */
	onRow?: (path: string) => void;
	onMenu?: (path: string, at: { x: number; y: number }) => void;
}

/** Totals per path, rolled up, as a tree you can open: "School 6h 20m" › "Math 2h". */
export function totalsTree(parent: HTMLElement, rolled: Map<string, number>, names: Map<string, string>, o: TotalsOptions): HTMLElement {
	const box = parent.createDiv({ cls: "hours-totals" });
	const keys = [...rolled.keys()];
	const top = Math.max(1, ...[...rolled.entries()].filter(([k]) => !k.includes("/")).map(([, v]) => v));
	const kids = (k: string) =>
		keys
			.filter((x) => (k ? x.startsWith(k + "/") && !x.slice(k.length + 1).includes("/") : !x.includes("/")))
			.sort((a, b) => (rolled.get(b) ?? 0) - (rolled.get(a) ?? 0));
	const start = o.under ? o.under.toLowerCase() : "";
	const draw = (into: HTMLElement, k: string, depth: number) => {
		for (const c of kids(k)) {
			const name = names.get(c) ?? c;
			const has = kids(c).length > 0;
			const item = into.createDiv({ cls: "tree-item hours-total" });
			const self = item.createDiv({ cls: "tree-item-self hours-total-self" + (has ? " is-clickable mod-collapsible" : "") });
			const icon = self.createDiv({ cls: "tree-item-icon collapse-icon" + (has ? "" : " hours-hidden") });
			setIcon(icon, "right-triangle");
			const inner = self.createDiv({ cls: "tree-item-inner" });
			dot(inner, name, o.rows);
			inner.createSpan({ cls: "hours-total-name", text: leafOf(name) });
			const r = o.ratings?.get(c);
			if (r && r.min > 0 && o.scale !== "off") inner.createSpan({ cls: "hours-total-rating", text: `★${(Math.round((r.sum / r.min) * 10) / 10).toFixed(1)}` });
			const flair = self.createDiv({ cls: "tree-item-flair-outer" });
			flair.createSpan({ cls: "tree-item-flair", text: duration(roundTo(rolled.get(c) ?? 0, o.step ?? 1)) });
			const meter = item.createDiv({ cls: "hours-meter" });
			const fill = meter.createDiv({ cls: "hours-meter-fill" });
			fill.setCssStyles({ width: `${Math.round(((rolled.get(c) ?? 0) / top) * 100)}%` });
			paintPath(fill, name, o.rows);
			const children = item.createDiv({ cls: "tree-item-children" });
			let open = depth < (o.open ?? 1) - 1;
			const sync = () => {
				item.toggleClass("is-collapsed", !open);
				icon.toggleClass("is-collapsed", !open);
				children.toggleClass("hours-hidden", !open);
				if (open && !children.childElementCount) draw(children, c, depth + 1);
			};
			if (o.onMenu) {
				const menu = o.onMenu;
				self.addEventListener("contextmenu", (ev) => {
					ev.preventDefault();
					menu(name, { x: ev.clientX, y: ev.clientY });
				});
				// The Menu key or Shift+F10 opens the same menu, as on every other row.
				self.addEventListener("keydown", (ev) => {
					if (ev.target !== self || !(ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10"))) return;
					ev.preventDefault();
					const r = self.getBoundingClientRect();
					menu(name, { x: r.left + Math.min(40, r.width / 2), y: r.bottom });
				});
			}
			if (!has && o.onRow) {
				const go = o.onRow;
				self.addClass("is-clickable");
				self.setAttrs({ tabindex: "0", role: "button", "aria-label": `Show ${name} in the diary` });
				self.addEventListener("click", () => go(name));
				self.addEventListener("keydown", (ev) => {
					if (ev.key === "Enter" || ev.key === " ") {
						ev.preventDefault();
						go(name);
					}
				});
			}
			if (has) {
				self.setAttr("tabindex", "0");
				self.setAttr("aria-expanded", String(open));
				const toggle = () => {
					open = !open;
					self.setAttr("aria-expanded", String(open));
					sync();
				};
				self.addEventListener("click", toggle);
				self.addEventListener("keydown", (ev) => {
					if (ev.key === "Enter" || ev.key === " ") {
						ev.preventDefault();
						toggle();
					}
				});
			}
			sync();
		}
	};
	draw(box, start && rolled.has(start) ? start : "", 0);
	if (!box.childElementCount) box.createDiv({ cls: "hours-empty", text: "Nothing tracked." });
	return box;
}

/** "Worth it: 3h of 7h" with a thin bar. */
export function worthLine(parent: HTMLElement, good: number, total: number, rating: number | null, scale: RatingScale): HTMLElement {
	const el = parent.createDiv({ cls: "hours-worth" });
	const text = el.createDiv({ cls: "hours-worth-text" });
	text.createSpan({ text: "Worth it " });
	text.createSpan({ cls: "hours-strong", text: duration(good) });
	text.createSpan({ cls: "hours-muted", text: ` of ${duration(total)}` });
	if (rating !== null && scale !== "off") text.createSpan({ cls: "hours-muted", text: ` · ★${rating.toFixed(1)}` });
	const m = el.createDiv({ cls: "hours-meter" });
	const f = m.createDiv({ cls: "hours-meter-fill is-good" });
	f.setCssStyles({ width: total > 0 ? `${Math.round((good / total) * 100)}%` : "0%" });
	return el;
}

export function icon(parent: HTMLElement, name: string, label: string, onClick: (ev: MouseEvent) => void, cls = "clickable-icon"): HTMLElement {
	const b = parent.createDiv({ cls, attr: { "aria-label": label, role: "button", tabindex: "0" } });
	setIcon(b, name);
	b.addEventListener("click", onClick);
	b.addEventListener("keydown", (ev) => {
		if (ev.key === "Enter" || ev.key === " ") {
			ev.preventDefault();
			b.click();
		}
	});
	return b;
}
