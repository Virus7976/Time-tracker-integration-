/**
 * Moment-style date formats ("YYYY-MM-DD", "YYYY/MM/dddd, MMMM Do", "[Week] ww") without moment, so the
 * format code runs in tests and matches what Obsidian's daily notes write. In Obsidian the plugin passes
 * window.moment instead (see DateFormatter); this one is the fallback and the reference for the tests.
 */

export interface DateFormatter {
	/** The text for a date ("YYYY-MM-DD" in) in a moment format. */
	format(date: string, fmt: string): string;
	/** The date ("YYYY-MM-DD") a text stands for in a format, or null. Strict: the whole text must match. */
	parse(text: string, fmt: string): string | null;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = (n: number, w = 2) => String(n).padStart(w, "0");

const TOKENS = ["YYYY", "GGGG", "gggg", "MMMM", "MMM", "dddd", "DDDD", "ddd", "DDD", "YY", "MM", "Do", "DD", "dd", "WW", "ww", "HH", "mm", "M", "D", "d", "Q", "W", "w", "H", "m", "E", "e", "A", "a"];

type Part = { lit: string } | { tok: string };

function tokenize(fmt: string): Part[] {
	const out: Part[] = [];
	let i = 0;
	let lit = "";
	const flush = () => {
		if (lit) out.push({ lit });
		lit = "";
	};
	while (i < fmt.length) {
		if (fmt[i] === "[") {
			const j = fmt.indexOf("]", i);
			if (j > i) {
				lit += fmt.slice(i + 1, j);
				i = j + 1;
				continue;
			}
		}
		const t = TOKENS.find((k) => fmt.startsWith(k, i));
		if (t) {
			flush();
			out.push({ tok: t });
			i += t.length;
		} else {
			lit += fmt[i];
			i++;
		}
	}
	flush();
	return out;
}

function ordinal(n: number): string {
	const s = n % 100;
	if (s >= 11 && s <= 13) return `${n}th`;
	return n + (["th", "st", "nd", "rd"][n % 10] ?? "th");
}

/** ISO week number and ISO week year. */
function isoWeek(d: Date): [number, number] {
	const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
	const day = t.getUTCDay() || 7;
	t.setUTCDate(t.getUTCDate() + 4 - day);
	const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
	return [Math.ceil(((t.getTime() - y0.getTime()) / 86400000 + 1) / 7), t.getUTCFullYear()];
}

/** Locale week (moment's "en" locale: weeks start Sunday, the week with Jan 1 is week 1). */
function localeWeek(d: Date): [number, number] {
	const sat = new Date(d.getFullYear(), d.getMonth(), d.getDate() + (6 - d.getDay()));
	const y = sat.getFullYear();
	const jan1 = new Date(y, 0, 1);
	const firstSun = new Date(y, 0, 1 - jan1.getDay());
	const sun = new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay());
	return [Math.round((sun.getTime() - firstSun.getTime()) / (7 * 86400000)) + 1, y];
}

function dayOfYear(d: Date): number {
	return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 1)) / 86400000) + 1;
}

function fmtToken(t: string, d: Date): string {
	switch (t) {
		case "YYYY": return String(d.getFullYear());
		case "YY": return pad(d.getFullYear() % 100);
		case "GGGG": return String(isoWeek(d)[1]);
		case "gggg": return String(localeWeek(d)[1]);
		case "Q": return String(Math.floor(d.getMonth() / 3) + 1);
		case "MMMM": return MONTHS[d.getMonth()];
		case "MMM": return MONTHS[d.getMonth()].slice(0, 3);
		case "MM": return pad(d.getMonth() + 1);
		case "M": return String(d.getMonth() + 1);
		case "DDDD": return pad(dayOfYear(d), 3);
		case "DDD": return String(dayOfYear(d));
		case "DD": return pad(d.getDate());
		case "Do": return ordinal(d.getDate());
		case "D": return String(d.getDate());
		case "dddd": return DAYS[d.getDay()];
		case "ddd": return DAYS[d.getDay()].slice(0, 3);
		case "dd": return DAYS[d.getDay()].slice(0, 2);
		case "d": return String(d.getDay());
		case "e": return String(d.getDay());
		case "E": return String(d.getDay() || 7);
		case "WW": return pad(isoWeek(d)[0]);
		case "W": return String(isoWeek(d)[0]);
		case "ww": return pad(localeWeek(d)[0]);
		case "w": return String(localeWeek(d)[0]);
		case "HH": return "00";
		case "H": case "m": return "0";
		case "mm": return "00";
		case "A": return "AM";
		case "a": return "am";
	}
	return t;
}

function toDate(date: string): Date | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
	return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const plainFormatter: DateFormatter = {
	format(date, fmt) {
		const d = toDate(date);
		if (!d) return date;
		return tokenize(fmt).map((p) => ("lit" in p ? p.lit : fmtToken(p.tok, d))).join("");
	},
	parse(text, fmt) {
		const parts = tokenize(fmt);
		const groups: string[] = [];
		let re = "^";
		for (const p of parts) {
			if ("lit" in p) {
				re += esc(p.lit);
				continue;
			}
			groups.push(p.tok);
			switch (p.tok) {
				case "YYYY": case "GGGG": case "gggg": re += "(\\d{4})"; break;
				case "MMMM": re += `(${MONTHS.join("|")})`; break;
				case "MMM": re += `(${MONTHS.map((m) => m.slice(0, 3)).join("|")})`; break;
				case "dddd": re += `(${DAYS.join("|")})`; break;
				case "ddd": re += `(${DAYS.map((m) => m.slice(0, 3)).join("|")})`; break;
				case "dd": re += `(${DAYS.map((m) => m.slice(0, 2)).join("|")})`; break;
				case "Do": re += "(\\d{1,2})(?:st|nd|rd|th)"; break;
				case "DDDD": re += "(\\d{3})"; break;
				case "A": re += "(AM|PM)"; break;
				case "a": re += "(am|pm)"; break;
				case "YY": case "MM": case "DD": case "WW": case "ww": case "HH": case "mm": re += "(\\d{2})"; break;
				default: re += "(\\d{1,3})";
			}
		}
		const m = new RegExp(re + "$", "i").exec(text);
		if (!m) return null;
		let y: number | null = null, mo: number | null = null, day: number | null = null, doy: number | null = null;
		groups.forEach((t, i) => {
			const v = m[i + 1];
			if (t === "YYYY") y = +v;
			else if (t === "YY") y = 2000 + +v;
			else if (t === "MM" || t === "M") mo = +v - 1;
			else if (t === "MMMM") mo = MONTHS.findIndex((x) => x.toLowerCase() === v.toLowerCase());
			else if (t === "MMM") mo = MONTHS.findIndex((x) => x.slice(0, 3).toLowerCase() === v.toLowerCase());
			else if (t === "DD" || t === "D" || t === "Do") day = +v;
			else if (t === "DDDD" || t === "DDD") doy = +v;
		});
		if (y === null) return null;
		let d: Date;
		if (mo !== null && day !== null) d = new Date(y, mo, day);
		else if (doy !== null) d = new Date(y, 0, doy);
		else return null;
		if (mo !== null && day !== null && (d.getMonth() !== mo || d.getDate() !== day)) return null;
		const out = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
		// The text must say the same date back (a wrong weekday name means no match).
		return this.format(out, fmt).toLowerCase() === text.toLowerCase() ? out : null;
	},
};
