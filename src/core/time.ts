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

/**
 * A day the way you would say it: "today", "yesterday", "tomorrow", else "Tue 22 Dec" (with the year when it
 * is not this year's). For a row or a question that would otherwise not say which day.
 */
export function dayName(date: string, today: string): string {
	if (date === today) return "today";
	if (date === addDays(today, -1)) return "yesterday";
	if (date === addDays(today, 1)) return "tomorrow";
	const d = parseYmd(date);
	if (!d) return date;
	const o: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" };
	if (date.slice(0, 4) !== today.slice(0, 4)) o.year = "numeric";
	return d.toLocaleDateString(undefined, o);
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
/**
 * Where an edited end lands, in minutes from the start of the entry's day. A typed end after the start is the same
 * day, one at or before it the next day, so a run left on overnight is fixed by typing the real end. An end left
 * alone keeps its day ([orig]). [day] 0 or 1 forces it.
 */
export function endAt(start: number, endTime: number, orig: number | null, typed: boolean, day: 0 | 1 | null = null): number {
	const t = ((endTime % DAY) + DAY) % DAY;
	if (day !== null) return t + day * DAY;
	if (!typed && orig !== null && orig >= DAY) {
		const kept = t + Math.floor(orig / DAY) * DAY;
		if (kept > start) return kept;
	}
	return t <= start ? t + DAY : t;
}

export function parseHhmm(s: string): number | null {
	const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
	if (!m) return null;
	const h = +m[1], mi = +m[2];
	if (h > 23 || mi > 59) return null;
	return h * 60 + mi;
}

/**
 * A time as people type it, in minutes after midnight: "5:20", "05:20", "520", "0520", "17", "17:05",
 * "5.20", "5:20 pm", "5pm", "12am". Without am or pm it is a 24-hour time. Null when it is not a time.
 */
export function parseTimeText(s: string): number | null {
	const t = s.trim().toLowerCase().replace(/\s+/g, "");
	const m = /^(\d{1,4})(?:[:.h](\d{2}))?(a|am|a\.m\.|p|pm|p\.m\.)?$/.exec(t);
	if (!m) return null;
	let h: number, mi: number;
	if (m[2] !== undefined) {
		if (m[1].length > 2) return null;
		h = +m[1];
		mi = +m[2];
	} else if (m[1].length <= 2) {
		h = +m[1];
		mi = 0;
	} else {
		// "520" is 5:20, "1705" is 17:05.
		h = +m[1].slice(0, -2);
		mi = +m[1].slice(-2);
	}
	if (mi > 59) return null;
	if (m[3]) {
		if (h < 1 || h > 12) return null;
		h = (h % 12) + (m[3].startsWith("p") ? 12 : 0);
	} else if (h > 23) return null;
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

let h24 = true;

/** How times show on screen: 24-hour ("14:10") or 12-hour ("2:10 PM"), from Obsidian's language (moment's LT). */
export function setH24(on: boolean): void {
	h24 = on;
}

export function isH24(): boolean {
	return h24;
}

/** A time for the screen in the chosen style. Notes always keep 24-hour times (hhmm). Past a day wraps. */
export function shownTime(min: number, on24 = h24): string {
	if (on24) return hhmm(min);
	const m = ((Math.round(min) % DAY) + DAY) % DAY;
	const h = Math.floor(m / 60), mm = m % 60;
	return `${h % 12 === 0 ? 12 : h % 12}:${String(mm).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
