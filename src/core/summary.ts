/**
 * "Tracked today" as plain markdown, to paste into a note: it stays readable in any app, in an export or on
 * a phone without Hours. The live view is the ```hours``` block; this is the written record. Pure.
 */
import { sumDays, type Day } from "./day";
import { segments } from "./paths";
import { tagsOf } from "./tags";
import { duration as exactDuration, roundTo } from "./time";
import { amount, byPath, formatMoney, moneyAny } from "./money";
import type { PathRow } from "./paths";
import { goalHits, goalWords, hitsWords, progressOver, type Goal } from "./goals";

export interface SummaryOptions {
	/** "Tracked today", "Tracked this week". */
	title: string;
	/** Rated minutes count. Off: the Good part is left out. */
	ratings: boolean;
	/** Most children named after a path. */
	children?: number;
	/** Goals from the paths table, each written with how far along it got and the days it was hit. */
	goals?: { path: string; goal: Goal }[];
	today?: string;
	weekStart?: number;
	/** Days off: they pause goals. */
	off?: (date: string) => boolean;
	/** Round times to this many minutes (`rounding` when `rounding-scope` covers export). */
	step?: number;
	/** The path table: money shows when a path has a Rate. */
	rows?: Map<string, PathRow>;
}

/** Minutes per tag over days, most first. */
export function tagMinutes(days: Day[]): { tag: string; min: number }[] {
	const m = new Map<string, { tag: string; min: number }>();
	for (const d of days)
		for (const e of d.entries)
			for (const t of tagsOf(e.note)) {
				const k = t.toLowerCase();
				const c = m.get(k) ?? { tag: t, min: 0 };
				c.min += e.min;
				m.set(k, c);
			}
	return [...m.values()].sort((a, b) => b.min - a.min || a.tag.localeCompare(b.tag));
}

export function summaryMarkdown(days: Day[], o: SummaryOptions): string {
	const step = o.step ?? 1;
	const duration = (m: number) => exactDuration(roundTo(m, step));
	const sum = sumDays(days);
	if (!sum.total) return `**${o.title}:** nothing.\n`;
	const head = [`**${o.title}:** ${duration(sum.total)}`];
	if (o.rows && moneyAny(o.rows.values())) {
		const money = amount(byPath(days, o.rows), o.rows, step);
		if (money > 0) head.push(`${formatMoney(money)} earned`);
	}
	if (o.ratings && sum.good) head.push(`Good ${duration(sum.good)}`);
	if (sum.untracked) head.push(`${duration(sum.untracked)} not tracked`);
	const lines = [head.join(" · ")];
	const keys = [...sum.rolled.keys()];
	const tops = keys.filter((k) => segments(k).length === 1).sort((a, b) => sum.rolled.get(b)! - sum.rolled.get(a)! || a.localeCompare(b));
	const most = o.children ?? 3;
	for (const k of tops) {
		const kids = keys
			.filter((c) => segments(c).length === 2 && c.startsWith(k + "/"))
			.sort((a, b) => sum.rolled.get(b)! - sum.rolled.get(a)! || a.localeCompare(b));
		const shown = kids.slice(0, most).map((c) => `${segments(sum.names.get(c) ?? c)[1]} ${duration(sum.rolled.get(c)!)}`);
		if (kids.length > most) shown.push(`${kids.length - most} more`);
		lines.push(`- ${sum.names.get(k) ?? k} ${duration(sum.rolled.get(k)!)}${shown.length ? ` (${shown.join(", ")})` : ""}`);
	}
	const tags = tagMinutes(days).slice(0, 6);
	// In code, so the summary does not add the tags to the note itself.
	if (tags.length) lines.push(`- Tags: ${tags.map((t) => `\`#${t.tag}\` ${duration(t.min)}`).join(", ")}`);
	// "Reading, 30m a day: 3h 10m of 3h 30m, hit 5 of 7 days", as the phone's report writes its goals.
	for (const { path, goal } of o.goals ?? []) {
		const p = progressOver(goal, path, o.today ? days.filter((d) => d.date <= o.today!) : days);
		if (!p) continue;
		const h = days.length > 1 && o.today ? goalHits(goal, path, days, o.today, o.weekStart ?? 1, o.off) : null;
		lines.push(`- Goal ${path}, ${goalWords(goal).replace(/^Under/, "under")}: ${duration(p.done)} of ${duration(p.target)}${h ? `, ${hitsWords(h).replace(/^Hit/, "hit").replace(/^Kept/, "kept")}` : ""}`);
	}
	return lines.join("\n") + "\n";
}
