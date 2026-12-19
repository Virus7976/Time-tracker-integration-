/** Dates as "YYYY-MM-DD" strings and times as minutes after midnight. Pure, no clock reads. */

export const DAY = 1440;

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** "2026-12-19" for a local Date. */
export function ymd(d: Date): string {
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A local Date at midnight for "2026-12-19", or null when the text is not a real date. */
export function parseYmd(s: string): Date | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
	if (!m) return null;
	const d = new Date(+m[1], +m[2] - 1, +m[3]);
	if (d.getFullYear() !== +m[1] || d.getMonth() !== +m[2] - 1 || d.getDate() !== +m[3]) return null;
	return d;
}

export function isYmd(s: string): boolean {
	return parseYmd(s) !== null;
}

/** The date n days after (or before) date. */
export function addDays(date: string, n: number): string {
	const d = parseYmd(date);
	if (!d) return date;
	d.setDate(d.getDate() + n);
	return ymd(d);
}

/** Whole days from a to b (b - a). */
export function daysBetween(a: string, b: string): number {
	const x = parseYmd(a), y = parseYmd(b);
	if (!x || !y) return 0;
	return Math.round((Date.UTC(y.getFullYear(), y.getMonth(), y.getDate()) - Date.UTC(x.getFullYear(), x.getMonth(), x.getDate())) / 86400000);
}

/** Every date from a to b, both included. Empty when b is before a. */
export function dateRange(a: string, b: string): string[] {
	const out: string[] = [];
	const n = daysBetween(a, b);
	for (let i = 0; i <= n; i++) out.push(addDays(a, i));
	return out;
}

/** Monday of the week holding date (weeks start on weekStart: 0 Sunday, 1 Monday). */
export function weekStartOf(date: string, weekStart = 1): string {
	const d = parseYmd(date);
	if (!d) return date;
	const back = (d.getDay() - weekStart + 7) % 7;
	return addDays(date, -back);
}

export function monthStartOf(date: string): string {
	return date.slice(0, 8) + "01";
}

export function monthEndOf(date: string): string {
	const d = parseYmd(monthStartOf(date));
	if (!d) return date;
	return ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

/** Minutes after midnight of a local Date. */
export function minuteOf(d: Date): number {
	return d.getHours() * 60 + d.getMinutes();
}

/** "07:05" for 425. Values past a day wrap (1500 → "01:00"). */
export function hhmm(min: number): string {
	const m = ((Math.floor(min) % DAY) + DAY) % DAY;
	return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** 425 for "07:05" or "7:05". Null when not a time. */
export function parseHhmm(s: string): number | null {
	const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
	if (!m) return null;
	const h = +m[1], mi = +m[2];
	if (h > 23 || mi > 59) return null;
	return h * 60 + mi;
}

/** "2h 10m", "45m", "0m". */
export function duration(min: number): string {
	const m = Math.max(0, Math.round(min));
	const h = Math.floor(m / 60), r = m % 60;
	if (h === 0) return `${r}m`;
	return r === 0 ? `${h}h` : `${h}h ${r}m`;
}

/** "1:12:05" for a running timer, from milliseconds. */
export function clock(ms: number): string {
	const s = Math.max(0, Math.floor(ms / 1000));
	const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
	return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}

/** Rounds minutes to the nearest step (1, 5 or 15). */
export function roundTo(min: number, step: number): number {
	if (!(step > 1)) return Math.round(min);
	return Math.round(min / step) * step;
}
