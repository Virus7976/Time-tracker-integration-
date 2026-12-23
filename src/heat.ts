/**
 * A year as a cell a day, the way a contribution calendar shows it: one column a week, a row a weekday, each cell
 * as full as the time on that day. Used by Review's Year view and the block's `show: year`.
 *
 * One stop for the keyboard, not 365: the grid takes focus and the arrow keys move a cursor over the days (left
 * and right a week, up and down a day), Enter opens the day. Pointing at a cell names it.
 */
import { setTooltip } from "obsidian";
import type { PathRow } from "./core/paths";
import { duration, parseYmd } from "./core/time";
import { weekColumns, yearWords, type PathYear, type YearCell } from "./core/year";
import { paintPath } from "./render";

let uid = 0;

const cellText = (c: YearCell) => {
	const d = parseYmd(c.date);
	const day = d ? d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) : c.date;
	return `${day} · ${c.minutes ? duration(c.minutes) : "nothing"}`;
};

export function heatmap(parent: HTMLElement, y: PathYear, o: { path: string; title: string; rows: Map<string, PathRow>; weekStart: number; onDay?: (date: string) => void }): HTMLElement {
	const box = parent.createDiv({ cls: "hours-heat" });
	const head = box.createDiv({ cls: "hours-heat-head" });
	head.createSpan({ cls: "hours-heat-title", text: o.title });
	head.createSpan({ cls: "hours-muted", text: y.days ? yearWords(y) : "Nothing this year" });
	const cols = weekColumns(y.cells, o.weekStart);
	const flat: YearCell[] = [];
	const id = `hours-heat-${++uid}`;
	const grid = box.createDiv({ cls: "hours-heat-grid", attr: { tabindex: "0", role: "grid", "aria-label": `${o.title}: ${yearWords(y)}. Arrow keys move over the days, Enter opens one.` } });
	if (o.path) paintPath(grid, o.path, o.rows);
	// Month names over the column each month starts in.
	const months = box.createDiv({ cls: "hours-heat-months", attr: { "aria-hidden": "true" } });
	box.insertBefore(months, grid);
	months.setCssProps({ "--hours-heat-cols": String(cols.length) });
	cols.forEach((col, ci) => {
		const first = col.find((c) => !!c?.date.endsWith("-01"));
		if (first) {
			const d = parseYmd(first.date);
			months.createSpan({ text: d ? d.toLocaleDateString(undefined, { month: "short" }) : "" }).setCssProps({ "--hours-heat-col": String(ci + 1) });
		}
		const ce = grid.createDiv({ cls: "hours-heat-col" });
		for (const c of col) {
			const cell = ce.createDiv({ cls: "hours-heat-cell" + (c ? "" : " is-blank") });
			if (!c) continue;
			cell.setAttr("data-i", String(flat.length));
			flat.push(c);
			if (c.minutes) cell.setCssProps({ "--hours-fill": c.fill.toFixed(2) });
			else cell.addClass("is-empty");
			setTooltip(cell, cellText(c), { delay: 200 });
		}
	});
	let at = flat.length - 1;
	const cells = () => grid.querySelectorAll<HTMLElement>(".hours-heat-cell[data-i]");
	const show = (i: number) => {
		at = Math.max(0, Math.min(flat.length - 1, i));
		const list = cells();
		list.forEach((c) => {
			c.removeClass("is-active");
			c.removeAttribute("id");
		});
		const el = list[at];
		if (!el) return;
		el.addClass("is-active");
		el.id = `${id}-cell`;
		grid.setAttr("aria-activedescendant", el.id);
		el.setAttr("aria-label", cellText(flat[at]));
	};
	grid.addEventListener("focus", () => show(at));
	grid.addEventListener("blur", () => cells().forEach((c) => c.removeClass("is-active")));
	grid.addEventListener("keydown", (ev) => {
		const step = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1, Home: -1e6, End: 1e6 }[ev.key];
		if (step !== undefined) {
			ev.preventDefault();
			ev.stopPropagation();
			show(at + step);
		} else if ((ev.key === "Enter" || ev.key === " ") && o.onDay && flat[at]) {
			ev.preventDefault();
			o.onDay(flat[at].date);
		}
	});
	const onDay = o.onDay;
	if (onDay)
		grid.addEventListener("click", (ev) => {
			const i = (ev.target as HTMLElement).closest<HTMLElement>("[data-i]")?.getAttr("data-i");
			if (i != null && flat[+i]) onDay(flat[+i].date);
		});
	return box;
}
