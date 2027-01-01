/**
 * Round times where you choose (shared `rounding` + `rounding-scope`), and money per hour from a path's "Rate" column,
 * as ObsiTime's data/Money.kt. Only what is shown or sent rounds: an entry always keeps its exact minute in the notes.
 * Review rounds as "review"; the summary you insert rounds as "export"; the daily note totals round as "totals".
 *
 * A rate passes down to the paths under it (Work at 50 makes Work/Acme 50 unless Acme has its own). Money shows only
 * when some path has a rate, and it is never guessed: no learned offer sets one. Pure.
 */
import type { Day } from "./day";
import { isOffEntry } from "./offClock";
import { ancestors, isUnder, keyOf, type PathRow } from "./paths";
import { roundingIn, type Shared } from "./shared";
import { duration, roundTo } from "./time";

/** The step for a place: `rounding` when the scope covers it, else 1 (exact). */
export function roundStep(s: Pick<Shared, "rounding" | "roundingScope">, place: "totals" | "review" | "export"): number {
	return s.rounding > 1 ? roundingIn(s, place) : 1;
}

/** A duration rounded to a step. */
export function roundedDuration(min: number, step: number): string {
	return duration(roundTo(min, step));
}

/** True when any path has a rate: the only time money shows anywhere. */
export function moneyAny(rows: Iterable<PathRow>): boolean {
	for (const r of rows) if (r.rate !== undefined && r.rate !== null) return true;
	return false;
}

/** The path's own rate or the nearest one above it, with the path that set it. Null when none. */
export function rateFor(path: string, rows: Map<string, PathRow>): { path: string; rate: number } | null {
	for (const a of [...ancestors(path)].reverse()) {
		const r = rows.get(keyOf(a));
		if (r && r.rate !== undefined && r.rate !== null) return { path: r.path || a, rate: r.rate };
	}
	return null;
}

/** Each path's minutes rounded to `step`, times its rate. Paths with no rate add nothing. Rounded to cents. */
export function amount(byPath: Map<string, number>, rows: Map<string, PathRow>, step = 1): number {
	let cents = 0;
	for (const [p, m] of byPath) {
		const r = rateFor(p, rows);
		if (!r) continue;
		cents += Math.round((roundTo(m, step) / 60) * r.rate * 100);
	}
	return cents / 100;
}

/** Only the paths at or under `parent` ("" = all). */
export function under(byPath: Map<string, number>, parent: string): Map<string, number> {
	if (!parent) return byPath;
	return new Map([...byPath].filter(([p]) => isUnder(p, parent)));
}

/** Minutes per full path (as shown, old names resolved) over days, leaving out off-the-clock time. */
export function byPath(days: Day[], rows: Map<string, PathRow>): Map<string, number> {
	const out = new Map<string, number>();
	const names = new Map<string, string>();
	for (const d of days)
		for (const e of d.entries) {
			if (e.off === true || isOffEntry(e, rows)) continue;
			const k = keyOf(e.shown);
			const name = names.get(k) ?? e.shown;
			names.set(k, name);
			out.set(name, (out.get(name) ?? 0) + e.min);
		}
	return out;
}

/** "340", "12.50", "1,204": no cents when there are none. No currency sign: the desktop does not know yours. */
export function formatMoney(n: number, locale?: string): string {
	const whole = Math.abs(n - Math.round(n)) < 0.005;
	return new Intl.NumberFormat(locale, { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(n);
}

/** Plain number for sheets and CSV: "340.00". */
export function plainMoney(n: number): string {
	return n.toFixed(2);
}

/** A rate as the path menu shows it: "50 an hour". */
export function rateWords(rate: number): string {
	return `${formatMoney(rate)} an hour`;
}
