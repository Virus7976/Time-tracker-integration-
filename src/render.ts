/** Pieces the side panel, the code block and Review all draw: the day bar, rows, ratings, totals. */
import { setIcon, setTooltip } from "obsidian";
import type { Day, DayEntry, Gap } from "./core/day";
import { colourOf, leafOf, parentOf, segments, type PathRow } from "./core/paths";
import type { RatingScale } from "./core/shared";
import { DAY, daysBetween, duration, hhmm } from "./core/time";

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
	if (e.running) return `${hhmm(e.start)} –`;
	const end = e.end ?? e.until;
	const days = Math.floor(end / DAY);
	return `${hhmm(e.start)} – ${hhmm(end)}${days > 0 ? `+${days}` : ""}`;
}

export interface BarOptions {
	rows: Map<string, PathRow>;
	onEntry?: (e: DayEntry) => void;
	onGap?: (g: Gap) => void;
	/** Draws hour marks under the bar. */
	ticks?: boolean;
}

/** The 24-hour bar: one block per entry, gaps left open (and clickable to fill). */
export function dayBar(parent: HTMLElement, day: Day, o: BarOptions): HTMLElement {
	const wrap = parent.createDiv({ cls: "hours-bar-wrap" });
	const bar = wrap.createDiv({ cls: "hours-bar", attr: { role: "img", "aria-label": `${duration(day.total)} tracked` } });
	const pct = (m: number) => `${(Math.max(0, Math.min(DAY, m)) / DAY) * 100}%`;
	const block = (e: DayEntry, s: number, t: number) => {
		if (t <= s) return;
		const b = bar.createDiv({ cls: "hours-bar-block" + (e.running ? " is-running" : "") });
		b.setCssStyles({ left: pct(s), width: pct(t - s) });
		paintPath(b, e.shown, o.rows);
		setTooltip(b, `${e.shown} · ${rangeText(e)} · ${duration(e.min)}`);
		if (o.onEntry) {
			b.addClass("is-clickable");
			b.addEventListener("click", () => o.onEntry!(e));
		}
	};
	for (const e of day.spill) block(e, 0, e.until - daysBetween(e.date, day.date) * DAY);
	for (const e of day.entries) block(e, e.start, Math.min(DAY, e.until));
	if (o.onGap)
		for (const g of day.gaps) {
			const b = bar.createDiv({ cls: "hours-bar-gap is-clickable" });
			b.setCssStyles({ left: pct(g.start), width: pct(g.end - g.start) });
			setTooltip(b, `Not tracked · ${hhmm(g.start)} – ${hhmm(g.end)}`);
			b.addEventListener("click", () => o.onGap!(g));
		}
	if (o.ticks !== false) {
		const t = wrap.createDiv({ cls: "hours-ticks" });
		for (const h of [0, 6, 12, 18, 24]) {
			const s = t.createSpan({ text: String(h).padStart(2, "0") });
			s.setCssStyles({ left: pct(h * 60) });
		}
	}
	return wrap;
}

export interface TotalsOptions {
	rows: Map<string, PathRow>;
	/** Average rating per path key (sum, minutes), to show next to each. */
	ratings?: Map<string, { sum: number; min: number }>;
	scale: RatingScale;
	/** Paths start open to this depth (1 = only top paths shown). */
	open?: number;
	/** Only paths under this one. */
	under?: string;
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
			flair.createSpan({ cls: "tree-item-flair", text: duration(rolled.get(c) ?? 0) });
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
