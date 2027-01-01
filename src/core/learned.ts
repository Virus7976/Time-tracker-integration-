/**
 * Learned setup: one engine over every evidence function (candidates) that decides which single offer may show today,
 * so setup builds itself from use and never gets annoying, even after a year. A line-for-line port of ObsiTime's
 * data/LearnedSetup.kt and data/LearnedEvidence.kt, with the evidence functions of DayStart, BreakNudge, MinEntry,
 * WeekRules, CountsFor, Alongside and AwakeDays: same constants, offer ids and words, so the phone and Hours offer the
 * same things, and a No on one (the shared `declined-offers`) is a No on both. Pure.
 *
 * - Quiet first: nothing for QUIET_DAYS days of use AND QUIET_TRACKED_DAYS tracked days.
 * - Caps (never reset, not even by a Fresh start): PER_DAY a day, PER_7 in any 7 days, PER_30 in any 30, PER_YEAR a year.
 * - Back-off: after each No the next offer waits BACK_OFF_DAYS (1, 3, 7, 14, 30); YES_TO_STEP_BACK Yes in a row step back.
 * - An offer left unanswered for UNANSWERED_DAYS days counts as No; it may come back once, only when its evidence grew
 *   by REOFFER_GROWTH.
 * - KIND_NO_TO_MUTE No on one kind mute it for KIND_MUTE_DAYS. A No also quiets offers about the same path or setting
 *   (group) for GROUP_MUTE_DAYS.
 * - Set, then removed by hand = a strong No. Already set by hand = never offered (each evidence function checks).
 * - NO_STREAK_STOP No in a row, or only No for ALL_NO_DAYS: offers rest for NO_STREAK_REST_DAYS.
 * - A life change (the path mix moved more than LIFE_SHIFT) pauses offers for LIFE_PAUSE_DAYS, then Fresh start first.
 * - Evidence is checked again on the day it shows; gone = dropped silently (not a No).
 * - Only days on or after `learn-from`, and never imported entries.
 *
 * Not ported: day templates (Hours has none). The pyramid's daily-task and floor offers come in through `extra`.
 */
import type { Day, DayEntry } from "./day";
import { formatGoal } from "./goals";
import { findOverlaps, samePath } from "./overlaps";
import { fillsBlock, isUnder, keyOf, leafOf, parentOf, cleanPath, type PathRow } from "./paths";
import { awakeMinutes, awakeRange, declineOffer, hasDeclined, isDayOff, learnsFrom, mayOffer, offerId, WEEKDAYS, type Shared, type Weekday } from "./shared";
import { addDays, DAY, daysBetween, duration, hhmm, parseYmd, shownTime } from "./time";
import { longestStretch } from "./breakNudge";
import { isAlongside } from "./alongside";
import { weekEnd } from "./weekRules";
import { detailsModeOf, hasDetails } from "./details";
import { cleanDayStart, startMinute } from "./dayStart";

// ------------------------------------------------------------ Offers

/** One offer: its id (kind:what), the words, and what a Yes sets. */
export interface SetupOffer {
	id: string;
	kind: string;
	text: string;
	path?: string;
	target?: string;
	/** The shared setting a Yes writes, as the ObsiTime.md key and its value ("min-entry", "2"). */
	key?: string;
	value?: string;
	/** How many days the evidence rests on. */
	days: number;
}

export const COUNTS_FOR = "counts-for";
export const DAYS_OFF = "days-off";
export const FRESH_START = "fresh-start";
export const OFF_CLOCK_KIND = "off-the-clock";
export const ASK_KIND = "ask";
export const GOAL_KIND = "goal";
export const TEMPLATE_KIND = "template";
export const DAY_START_KIND = "day-starts";
export const AWAKE_KIND = "awake-day";
export const ALONGSIDE_KIND = "alongside";
export const BREAK_KIND = "break-after";
export const MIN_ENTRY_KIND = "min-entry";
export const DAILY_TASK_KIND = "daily-task";
export const FLOOR_KIND = "floor";

// ------------------------------------------------------------ Tunable rules

export const QUIET_DAYS = 7;
export const QUIET_TRACKED_DAYS = 10;
export const PER_DAY = 1;
export const PER_7 = 2;
export const PER_30 = 3;
export const PER_YEAR = 12;
export const BACK_OFF_DAYS = [1, 3, 7, 14, 30];
export const YES_TO_STEP_BACK = 2;
export const UNANSWERED_DAYS = 3;
export const REOFFER_GROWTH = 1.5;
export const MAX_COMEBACKS = 1;
export const KIND_NO_TO_MUTE = 2;
export const KIND_MUTE_DAYS = 90;
export const GROUP_MUTE_DAYS = 90;
export const NO_STREAK_STOP = 4;
export const NO_STREAK_REST_DAYS = 365;
export const ALL_NO_DAYS = 60;

export const MIN_DAYS = 3;
export const MIN_SHARE = 0.6;
export const WINDOW_DAYS = 21;

export const LIFE_SHIFT = 0.4;
export const LIFE_RECENT_DAYS = 7;
export const LIFE_BASE_DAYS = 28;
export const LIFE_MIN_RECENT = 4;
export const LIFE_MIN_BASE = 10;
export const LIFE_OVER_NOISE = 2.0;
export const LIFE_PAUSE_DAYS = 14;
export const LIFE_AGAIN_DAYS = 60;

export const MAX_TEXT = 60;
export const READ_DAYS = LIFE_RECENT_DAYS + LIFE_BASE_DAYS + 7;
export const KEEP_DAYS = 400;

/** Kinds about today only: one day of evidence is the point. */
export const TODAY_KINDS = new Set([COUNTS_FOR, DAYS_OFF, FRESH_START]);

/** When two offers are as strong, the one that saves more daily work goes first. */
export const KIND_ORDER = [FRESH_START, OFF_CLOCK_KIND, COUNTS_FOR, GOAL_KIND, DAILY_TASK_KIND, TEMPLATE_KIND, ASK_KIND, DAY_START_KIND, AWAKE_KIND, ALONGSIDE_KIND, BREAK_KIND, MIN_ENTRY_KIND, DAYS_OFF, FLOOR_KIND];

export const YES = "yes";
export const NO = "no";
export const UNANSWERED = "unanswered";
export const REMOVED = "removed";
export const DROPPED = "dropped";
const NO_LIKE = new Set([NO, UNANSWERED, REMOVED]);

/** One offer as it was shown: first and last day, how many days, its evidence then, and its answer ("" while waiting). */
export interface OfferLog {
	id: string;
	kind: string;
	group: string;
	first: string;
	last: string;
	shows: number;
	evidence: number;
	answer: string;
	answered: string;
}

/** What the offer engine remembers, on this device (Hours' data.json). */
export interface LearnedMemory {
	log: OfferLog[];
	/** After a big change in your days, nothing is offered until this day. */
	pauseUntil: string;
	/** The day that change was seen. */
	lifeSeen: string;
	/** When not blank: the Fresh start offer comes first once the pause is over, learning from this day. */
	freshFrom: string;
}

export const EMPTY_MEMORY: LearnedMemory = { log: [], pauseUntil: "", lifeSeen: "", freshFrom: "" };

// ------------------------------------------------------------ The days learning may use

export const IMPORT_DEVICE = "import";

export function imported(e: DayEntry): boolean {
	return (e.device ?? "").toLowerCase() === IMPORT_DEVICE;
}

type LearnS = Pick<Shared, "learnFrom">;

/** Days up to today that learning may use: on or after `learn-from`, imported entries left out. */
export function learnable(days: Day[], s: LearnS, today: string): Day[] {
	const out: Day[] = [];
	for (const d of days) {
		if (!parseYmd(d.date) || d.date > today || !learnsFrom(s, d.date)) continue;
		out.push(d.entries.some(imported) ? { ...d, entries: d.entries.filter((e) => !imported(e)) } : d);
	}
	return out;
}

/** Learnable days with time that counts: the quiet rule's tracked days. */
export function trackedDays(days: Day[], s: LearnS, today: string, offClock: (path: string) => boolean = () => false): number {
	return learnable(days, s, today).filter((d) => d.entries.some((e) => e.min > 0 && !offClock(e.shown))).length;
}

/** The first day with time on it: where "days of use" count from. */
export function firstUse(days: Day[], today: string): string {
	const ds = days.filter((d) => d.entries.some((e) => e.min > 0)).map((d) => d.date).sort();
	return ds[0] ?? today;
}

/** A path as an offer says it: its last part, shortened until the words fit MAX_TEXT. Null when it never fits. */
export function fit(path: string, words: (name: string) => string): string | null {
	const leaf = (leafOf(path) || path).trim();
	let n = leaf.length;
	while (n >= 3) {
		const name = n === leaf.length ? leaf : leaf.slice(0, n - 1).trimEnd() + "…";
		const t = words(name);
		if (t.length <= MAX_TEXT) return t;
		n--;
	}
	return null;
}

const BANNED = /(!|\bwe\b|notic|smart|\bAI\b|learn(ed)? (that|you))/i;

/** The wording rule: under MAX_TEXT, ends in a question, no banned words. */
export function wordsOk(text: string): boolean {
	return text.length <= MAX_TEXT && text.endsWith("?") && !BANNED.test(text.replace("Learn from", ""));
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SHORT = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Monday first, as Kotlin's DayOfWeek.entries: ties go to the earlier weekday. */
const MON_FIRST = [1, 2, 3, 4, 5, 6, 0];

function dow(date: string): number {
	return parseYmd(date)!.getDay();
}

// ------------------------------------------------------------ Off the clock: "Sleep ran overnight 6 times"

export const OFF_CLOCK_NIGHTS = 5;
export const OFF_CLOCK_NIGHT_MIN = 180;
export const OFF_CLOCK_NIGHT_START = 21 * 60;
export const OFF_CLOCK_NIGHT_END = DAY + 5 * 60;

/** Minutes of the night an entry of `date` covers, and which night that is (the evening's date). */
export function nightOf(date: string, e: DayEntry): [string, number] {
	const start = e.start;
	const until = Math.max(e.until, start);
	if (start < 5 * 60) return [addDays(date, -1), Math.max(0, Math.min(until, 5 * 60) - start)];
	return [date, Math.max(0, Math.min(until, OFF_CLOCK_NIGHT_END) - Math.max(start, OFF_CLOCK_NIGHT_START))];
}

/** The off-the-clock switches: is a path off, and does it have its own switch. */
export interface Clock {
	isOff: (path: string) => boolean;
	isSet: (path: string) => boolean;
}

export function offClockEvidence(days: Day[], clock: Clock, s: Shared, today: string): SetupOffer | null {
	const from = addDays(today, -WINDOW_DAYS);
	const nights = new Map<string, Set<string>>();
	const seen = new Map<string, Set<string>>();
	const names = new Map<string, string>();
	for (const d of learnable(days, s, today)) {
		if (!(d.date > from && d.date < today)) continue;
		for (const e of d.entries) {
			const k = keyOf(e.shown);
			if (!k) continue;
			if (!names.has(k)) names.set(k, e.shown);
			(seen.get(k) ?? seen.set(k, new Set()).get(k)!).add(d.date);
			const [night, min] = nightOf(d.date, e);
			if (min >= OFF_CLOCK_NIGHT_MIN) (nights.get(k) ?? nights.set(k, new Set()).get(k)!).add(night);
		}
	}
	for (const [k, dates] of seen) if (dates.size >= MIN_DAYS && names.has(k) && clock.isOff(names.get(k)!)) return null;
	let best: SetupOffer | null = null;
	for (const [k, n] of nights) {
		const path = names.get(k);
		if (!path) continue;
		if (n.size < OFF_CLOCK_NIGHTS || n.size < (seen.get(k)?.size ?? 0) * MIN_SHARE) continue;
		if (clock.isSet(path) || clock.isOff(path)) continue;
		const id = `${OFF_CLOCK_KIND}:${k}`;
		if (hasDeclined(s, id)) continue;
		if (best && best.days >= n.size) continue;
		const text = fit(path, (name) => `${name} ran overnight ${n.size} times. Leave it out of totals?`);
		if (!text) continue;
		best = { id, kind: OFF_CLOCK_KIND, text, path, target: path, days: n.size };
	}
	return best;
}

// ------------------------------------------------------------ Always ask: "8 of 10 Reading entries had notes"

export const ASK_MIN_ENTRIES = 8;
export const ASK_SHARE = 0.7;
export const ASK_MIN_MINUTES = 5;

export function askEvidence(days: Day[], s: Shared, rows: Map<string, PathRow>, offClock: (path: string) => boolean, today: string): SetupOffer | null {
	if (detailsModeOf(s.askDetails) !== "evening") return null;
	const from = addDays(today, -WINDOW_DAYS);
	const by = new Map<string, { path: string; all: number; noted: number; dates: Set<string> }>();
	for (const d of learnable(days, s, today)) {
		if (!(d.date > from && d.date < today)) continue;
		for (const e of d.entries) {
			if (e.min < ASK_MIN_MINUTES || offClock(e.shown)) continue;
			const k = keyOf(e.shown);
			const t = by.get(k) ?? by.set(k, { path: e.shown, all: 0, noted: 0, dates: new Set() }).get(k)!;
			t.all++;
			if (hasDetails(e.note)) {
				t.noted++;
				t.dates.add(d.date);
			}
		}
	}
	let best: SetupOffer | null = null;
	for (const [k, t] of by) {
		if (t.all < ASK_MIN_ENTRIES || t.dates.size < MIN_DAYS || t.noted < t.all * ASK_SHARE) continue;
		if (rows.get(k)?.ask === true) continue;
		const id = `${ASK_KIND}:${k}`;
		if (hasDeclined(s, id)) continue;
		if (best && best.days >= t.dates.size) continue;
		const text = fit(t.path, (name) => `${t.noted} of ${t.all} ${name} entries had notes. Always ask?`);
		if (!text) continue;
		best = { id, kind: ASK_KIND, text, path: t.path, target: t.path, days: t.dates.size };
	}
	return best;
}

// ------------------------------------------------------------ Goal: "Reading: 9 of the last 14 days"

export const GOAL_DAYS_A_WEEK = 4;
export const GOAL_WEEKS = 2;
export const GOAL_DAY_MIN = 10;
export const GOAL_ROUND = 30;

function minutesOn(day: Day | undefined, key: string, offClock: (path: string) => boolean): number {
	return (day?.entries ?? []).filter((e) => !offClock(e.shown) && isUnder(e.shown, key)).reduce((t, e) => t + e.min, 0);
}

function hasGoalAbove(key: string, rows: Map<string, PathRow>): boolean {
	let p = key;
	while (p) {
		if ((rows.get(p)?.goal ?? "").trim()) return true;
		p = parentOf(p);
	}
	return false;
}

export function goalEvidence(days: Day[], s: Shared, rows: Map<string, PathRow>, offClock: (path: string) => boolean, today: string): SetupOffer | null {
	const span = GOAL_WEEKS * 7;
	if (!learnsFrom(s, addDays(today, -span))) return null;
	const byDate = new Map(learnable(days, s, today).map((d) => [d.date, d]));
	const paths = new Map<string, string>();
	for (let back = 1; back <= span; back++)
		for (const e of byDate.get(addDays(today, -back))?.entries ?? []) if (!offClock(e.shown) && !paths.has(keyOf(e.shown))) paths.set(keyOf(e.shown), e.shown);
	let best: SetupOffer | null = null;
	let bestMinutes = 0;
	for (const [k, path] of paths) {
		if (hasGoalAbove(k, rows)) continue;
		const id = `${GOAL_KIND}:${k}`;
		if (hasDeclined(s, id)) continue;
		let done = 0;
		let least = Number.MAX_SAFE_INTEGER;
		let ok = true;
		for (let w = 0; w < GOAL_WEEKS; w++) {
			let weekDays = 0;
			let weekMin = 0;
			for (let i = 1; i <= 7; i++) {
				const m = minutesOn(byDate.get(addDays(today, -(w * 7 + i))), k, offClock);
				weekMin += m;
				if (m >= GOAL_DAY_MIN) weekDays++;
			}
			if (weekDays < GOAL_DAYS_A_WEEK) {
				ok = false;
				break;
			}
			done += weekDays;
			least = Math.min(least, weekMin);
		}
		if (!ok) continue;
		const goal = Math.floor(least / GOAL_ROUND) * GOAL_ROUND;
		if (goal < GOAL_ROUND) continue;
		if (best && (best.days > done || (best.days === done && bestMinutes >= goal))) continue;
		const amount = duration(goal);
		const text = fit(path, (name) => `${name}: ${done} of the last ${span} days. Aim for ${amount} a week?`);
		if (!text) continue;
		best = { id, kind: GOAL_KIND, text, path, target: path, value: formatGoal({ atLeast: true, minutes: goal, per: "week", days: [] }), days: done };
		bestMinutes = goal;
	}
	return best;
}

// ------------------------------------------------------------ Day starts at: "You often track past 01:00"

export const DAY_START_WINDOW = 14;
export const DAY_START_LATE_AFTER = 60;
export const DAY_START_MIN_DAYS = 3;
export const DAY_START_EARLY_UNTIL = 5 * 60;
export const DAY_START_OFFER = "04:00";
export const DAY_START_ENDS_BY = 4 * 60;

export function dayStartEvidence(days: Day[], s: Shared, today: string, counts: (e: DayEntry) => boolean, time: (m: number) => string = shownTime): SetupOffer | null {
	const id = `${DAY_START_KIND}:${DAY_START_OFFER}`;
	if (startMinute(s.dayStarts) > 0 || hasDeclined(s, id)) return null;
	const from = addDays(today, -DAY_START_WINDOW);
	const late = new Set<string>();
	for (const d of days) {
		if (!parseYmd(d.date)) continue;
		for (const e of d.entries) {
			if (!counts(e)) continue;
			let night: string;
			if (e.start >= DAY / 2 && e.until - DAY > DAY_START_LATE_AFTER && e.until - DAY <= DAY_START_ENDS_BY) night = d.date;
			else if (e.start < DAY_START_EARLY_UNTIL && e.until > DAY_START_LATE_AFTER && e.until <= DAY_START_ENDS_BY) night = addDays(d.date, -1);
			else continue;
			if (night > from && night < today && learnsFrom(s, night)) late.add(night);
		}
	}
	if (late.size < DAY_START_MIN_DAYS) return null;
	return { id, kind: DAY_START_KIND, text: `You often track past ${time(DAY_START_LATE_AFTER)}. Start your day at ${time(240)}?`, key: DAY_START_KIND, value: DAY_START_OFFER, days: late.size };
}

// ------------------------------------------------------------ Break reminder: "6 days had 2h+ without a break"

export const BREAK_WINDOW = 21;
export const BREAK_LONG_MIN = 120;
export const BREAK_MIN_DAYS = 5;
export const BREAK_MIN_SHARE = 0.6;

export function breakEvidence(days: Day[], s: Shared, today: string, off: (e: DayEntry) => boolean, alongside: (path: string) => boolean): SetupOffer | null {
	const id = `${BREAK_KIND}:90`;
	if (s.breakAfter > 0 || hasDeclined(s, id)) return null;
	const from = addDays(today, -BREAK_WINDOW);
	const window = days.filter((d) => parseYmd(d.date) && d.date > from && d.date < today && learnsFrom(s, d.date) && d.entries.length > 0);
	const long = window.filter((d) => longestStretch(d, off, alongside) >= BREAK_LONG_MIN).length;
	if (long < BREAK_MIN_DAYS || long < window.length * BREAK_MIN_SHARE) return null;
	return { id, kind: BREAK_KIND, text: `${long} days had 2h+ without a break. Remind at 90 min?`, key: "break-after", value: "90", days: long };
}

// ------------------------------------------------------------ Shortest entry: "You deleted 6 very short entries"

export const MIN_ENTRY_SHORT = 2;
export const MIN_ENTRY_WINDOW = 21;
export const MIN_ENTRY_COUNT = 5;
export const MIN_ENTRY_DAYS = 3;

/** `gone`: the dates of very short entries (under MIN_ENTRY_SHORT minutes) deleted by hand. */
export function minEntryEvidence(gone: string[], s: Shared, today: string): SetupOffer | null {
	const id = `${MIN_ENTRY_KIND}:2`;
	if (s.minEntry > 1 || hasDeclined(s, id)) return null;
	const from = addDays(today, -MIN_ENTRY_WINDOW);
	const recent = gone.filter((d) => parseYmd(d) && d > from && d <= today && learnsFrom(s, d));
	const n = new Set(recent).size;
	if (recent.length < MIN_ENTRY_COUNT || n < MIN_ENTRY_DAYS) return null;
	return { id, kind: MIN_ENTRY_KIND, text: `You deleted ${recent.length} very short entries. Keep 2 min and up?`, key: "min-entry", value: "2", days: n };
}

// ------------------------------------------------------------ Days off: "You marked 3 days off in a row"

export const OFF_RUN_DAYS = 3;

export function daysOffEvidence(today: string, s: Shared, weekStart: number): SetupOffer | null {
	const run = Array.from({ length: OFF_RUN_DAYS }, (_, i) => addDays(today, -i));
	if (!run.every((d) => isDayOff(s, d))) return null;
	if (run.some((d) => !s.daysOff.some((x) => x.trim() === d))) return null;
	const end = weekEnd(today, weekStart);
	if (end <= today) return null;
	const rest: string[] = [];
	for (let d = addDays(today, 1); d <= end; d = addDays(d, 1)) rest.push(d);
	if (rest.every((d) => isDayOff(s, d))) return null;
	const id = `${DAYS_OFF}:${end}`;
	if (hasDeclined(s, id)) return null;
	return { id, kind: DAYS_OFF, text: `You marked ${OFF_RUN_DAYS} days off in a row. Mark until ${DAY_NAMES[dow(end)]}?`, target: end, days: 0 };
}

// ------------------------------------------------------------ Counts for: "Cleaning filled Daily tasks"

export const COUNTS_MOSTLY = 0.5;
export const COUNTS_MIN_MINUTES = 15;

export function countsForOfferId(path: string, block: string): string {
	return `${COUNTS_FOR}:${keyOf(path)}:${keyOf(block)}`;
}

/** A plan block that was missed (little of its own path in its window), with its window. */
export interface MissedBlock {
	start: number;
	end: number;
	path: string;
}

export function countsForEvidence(block: MissedBlock, day: Day | null, rows: Map<string, PathRow>, offClock: (path: string) => boolean, declined: (id: string) => boolean): SetupOffer | null {
	if (!day || declined(COUNTS_FOR)) return null;
	const len = block.end - block.start;
	if (len <= 0) return null;
	const by = new Map<string, [string, number]>();
	for (const e of day.entries) {
		const path = e.shown;
		if (fillsBlock(path, block.path, rows) || offClock(path)) continue;
		if (isUnder(block.path, path)) continue;
		const a = Math.max(block.start, e.start), b = Math.min(block.end, e.until);
		if (b <= a) continue;
		const k = keyOf(path);
		by.set(k, [by.get(k)?.[0] ?? path, (by.get(k)?.[1] ?? 0) + b - a]);
	}
	let top: [string, number] | null = null;
	for (const v of by.values()) if (!top || v[1] > top[1]) top = v;
	if (!top) return null;
	const [path, minutes] = top;
	if (minutes < COUNTS_MIN_MINUTES || minutes < len * COUNTS_MOSTLY) return null;
	const id = countsForOfferId(path, block.path);
	if (declined(id)) return null;
	const leaf = (p: string) => leafOf(p) || p;
	return { id, kind: COUNTS_FOR, text: `${leaf(path)} filled ${leaf(block.path)}. Count it?`, path, target: cleanPath(block.path), days: 0 };
}

// ------------------------------------------------------------ Alongside: "Podcast overlapped Driving 4 times"

export const ALONGSIDE_WINDOW = 21;
export const ALONGSIDE_MIN_TIMES = 3;
export const ALONGSIDE_MIN_DAYS = 3;

export function alongsideEvidence(days: Day[], s: Shared, today: string, rows: Map<string, PathRow>, counts: (e: DayEntry) => boolean): SetupOffer | null {
	const from = addDays(today, -ALONGSIDE_WINDOW);
	const pairs = new Map<string, { times: number; days: Set<string>; aMin: number; bMin: number; a: string; b: string }>();
	for (const d of days) {
		if (!parseYmd(d.date) || !(d.date > from) || d.date > today || !learnsFrom(s, d.date)) continue;
		for (const o of findOverlaps(d)) {
			if (samePath(o) || !counts(o.a) || !counts(o.b)) continue;
			if (isAlongside(o.a.shown, rows) || isAlongside(o.b.shown, rows)) continue;
			const [x, y] = [o.a, o.b].sort((p, q) => (keyOf(p.shown) < keyOf(q.shown) ? -1 : keyOf(p.shown) > keyOf(q.shown) ? 1 : 0));
			const k = keyOf(x.shown) + "|" + keyOf(y.shown);
			const p = pairs.get(k) ?? pairs.set(k, { times: 0, days: new Set(), aMin: 0, bMin: 0, a: x.shown, b: y.shown }).get(k)!;
			p.times++;
			p.days.add(d.date);
			p.aMin += x.min;
			p.bMin += y.min;
		}
	}
	let best: { times: number; days: Set<string>; aMin: number; bMin: number; a: string; b: string } | null = null;
	for (const p of pairs.values()) if (p.times >= ALONGSIDE_MIN_TIMES && p.days.size >= ALONGSIDE_MIN_DAYS && (!best || p.times > best.times)) best = p;
	if (!best) return null;
	const [path, other] = best.aMin <= best.bMin ? [best.a, best.b] : [best.b, best.a];
	const id = `${ALONGSIDE_KIND}:${keyOf(path)}`;
	if (hasDeclined(s, id)) return null;
	const name = leafOf(path) || path;
	const w = leafOf(other) || other;
	return { id, kind: ALONGSIDE_KIND, text: `${name} overlapped ${w} ${best.times} times. Let it run alongside?`, path, target: other, days: best.days.size };
}

// ------------------------------------------------------------ Awake hours per weekday: "4 Fridays ran to 01:30"

export const AWAKE_WINDOW = 42;
export const AWAKE_MIN_DAYS = 3;
export const AWAKE_MIN_SHARE = 0.75;
export const AWAKE_LATE_BY = 30;
export const AWAKE_NIGHT_UNTIL = 4 * 60;
export const AWAKE_MIN_TRACKED = 5;
export const AWAKE_EVERY_DAY_MIN = 4;
export const AWAKE_EVERY_DAY = "all";
export const AWAKE_EVERY_DAY_MARGIN = 30;

/** The latest minute something that counts ran on a day, the next day's small hours in (past 1440). */
export function latestOf(day: Day | undefined, next: Day | undefined, counts: (e: DayEntry) => boolean): number | null {
	const a = (day?.entries ?? []).filter(counts).map((e) => e.until);
	const b = (next?.entries ?? []).filter((e) => counts(e) && e.start < AWAKE_NIGHT_UNTIL).map((e) => DAY + e.until);
	const all = [...a, ...b];
	return all.length ? Math.max(...all) : null;
}

function awakeEndOf(s: Shared, date: string): number {
	const [a, b] = awakeRange(s, date);
	return b < a ? DAY + b : b;
}

function roundUpHalf(m: number): number {
	return Math.min(Math.floor((m + 29) / 30) * 30, DAY + 210);
}

export function awakeEvidence(days: Day[], s: Shared, today: string, counts: (e: DayEntry) => boolean, time: (m: number) => string = shownTime): SetupOffer | null {
	const byDate = new Map(days.map((d) => [d.date, d]));
	const late = new Map<number, number[]>();
	for (const w of MON_FIRST) {
		const lates: number[] = [];
		let tracked = 0;
		for (let back = 1; back <= AWAKE_WINDOW; back++) {
			const d = addDays(today, -back);
			if (dow(d) !== w || !learnsFrom(s, d)) continue;
			const last = latestOf(byDate.get(d), byDate.get(addDays(d, 1)), counts);
			if (last === null) continue;
			tracked++;
			if (last >= awakeEndOf(s, d) + AWAKE_LATE_BY) lates.push(last);
		}
		if (tracked < AWAKE_MIN_TRACKED || lates.length < AWAKE_MIN_DAYS || lates.length < tracked * AWAKE_MIN_SHARE) continue;
		late.set(w, lates);
	}
	if (late.size >= AWAKE_EVERY_DAY_MIN) {
		const every = awakeEveryDay(late, s, time);
		if (every) return every;
	}
	let best: SetupOffer | null = null;
	let bestDays = 0;
	for (const [w, lates] of late) {
		const id = `${AWAKE_KIND}:${SHORT[w]}`;
		if (hasDeclined(s, id) || lates.length <= bestDays) continue;
		const until = roundUpHalf([...lates].sort((a, b) => a - b)[Math.floor(lates.length / 2)]);
		// The start of that weekday's hours now: its next date on or after today.
		let next = today;
		while (dow(next) !== w) next = addDays(next, 1);
		const [start] = awakeRange(s, next);
		const name = DAY_NAMES[w];
		best = { id, kind: AWAKE_KIND, text: `${lates.length} ${name}s ran to ${time(until)}. Move ${name}'s hours?`, key: `awake-${WEEKDAYS[w]}`, value: `${hhmm(start)}-${hhmm(until)}`, days: lates.length };
		bestDays = lates.length;
	}
	return best;
}

function awakeEveryDay(late: Map<number, number[]>, s: Shared, time: (m: number) => string): SetupOffer | null {
	const id = `${AWAKE_KIND}:${AWAKE_EVERY_DAY}`;
	if (hasDeclined(s, id)) return null;
	const all = [...late.values()].flat().sort((a, b) => a - b);
	const usual = all[Math.floor(all.length / 2)];
	const until = Math.min(roundUpHalf(usual) + AWAKE_EVERY_DAY_MARGIN, DAY + 210);
	const [start, end] = awakeMinutes(s.awake);
	const endNow = end < start ? DAY + end : end;
	if (endNow >= until) return null;
	const n = [...late.values()].reduce((t, l) => t + l.length, 0);
	return { id, kind: AWAKE_KIND, text: `You track until ${time(usual)} most nights. Remind until ${time(until)}?`, key: "awake", value: `${hhmm(start)}-${hhmm(until)}`, days: n };
}

// ------------------------------------------------------------ Every evidence function in one place

export interface Sources {
	today: string;
	days: Day[];
	s: Shared;
	rows?: Map<string, PathRow>;
	clock?: Clock;
	/** Dates of very short entries deleted by hand (min-entry). */
	shortGone?: string[];
	/** The review day's missed plan blocks, with that day (counts-for). */
	missed?: MissedBlock[];
	reviewDay?: Day | null;
	/** Week start (0 Sunday … 6 Saturday) for days off; null leaves that offer out. */
	weekStart?: number | null;
	alongside?: (path: string) => boolean;
	time?: (m: number) => string;
	/** More evidence functions (the pyramid's daily-task and floor), each given the learnable days. */
	extra?: ((days: Day[]) => SetupOffer | null)[];
}

const NO_CLOCK: Clock = { isOff: () => false, isSet: () => false };

/** Every offer whose evidence holds now, one per kind at most. A rule that throws is left out, never a crash. */
export function candidates(src: Sources): SetupOffer[] {
	const s = src.s;
	const today = src.today;
	const days = learnable(src.days, s, today);
	const rows = src.rows ?? new Map<string, PathRow>();
	const clock = src.clock ?? NO_CLOCK;
	const off = (p: string) => clock.isOff(p);
	const counts = (e: DayEntry) => !clock.isOff(e.shown);
	const declined = (id: string) => hasDeclined(s, id);
	const rules: (() => SetupOffer | null)[] = [
		() => {
			for (const b of src.missed ?? []) {
				const o = countsForEvidence(b, src.reviewDay ?? null, rows, off, declined);
				if (o) return o;
			}
			return null;
		},
		() => (src.weekStart === null || src.weekStart === undefined ? null : daysOffEvidence(today, s, src.weekStart)),
		() => awakeEvidence(days, s, today, counts, src.time),
		// A night in bed is not "2h without a break", even before that path is set Off the clock.
		() => breakEvidence(days, s, today, (e) => clock.isOff(e.shown) || nightOf(e.date, e)[1] >= OFF_CLOCK_NIGHT_MIN, src.alongside ?? (() => false)),
		() => minEntryEvidence(src.shortGone ?? [], s, today),
		() => offClockEvidence(days, clock, s, today),
		() => askEvidence(days, s, rows, off, today),
		() => goalEvidence(days, s, rows, off, today),
		...(src.extra ?? []).map((f) => () => f(days)),
		() => dayStartEvidence(days, s, today, counts, src.time),
		() => alongsideEvidence(days, s, today, rows, counts),
	];
	const out: SetupOffer[] = [];
	for (const r of rules) {
		try {
			const o = r();
			if (o && wordsOk(o.text)) out.push(o);
		} catch {
			// A rule that throws is left out.
		}
	}
	return out;
}

// ------------------------------------------------------------ Life change

function topOf(path: string): string {
	return keyOf(path).split("/")[0];
}

function mix(days: Day[], offClock: (path: string) => boolean): Map<string, number> {
	const by = new Map<string, number>();
	for (const d of days) for (const e of d.entries) if (!offClock(e.shown) && e.min > 0) by.set(topOf(e.shown), (by.get(topOf(e.shown)) ?? 0) + e.min);
	const total = [...by.values()].reduce((a, b) => a + b, 0);
	return total <= 0 ? new Map<string, number>() : new Map<string, number>([...by].map(([k, v]) => [k, v / total]));
}

function distance(a: Map<string, number>, b: Map<string, number>): number {
	let sum = 0;
	for (const k of new Set([...a.keys(), ...b.keys()])) sum += Math.abs((a.get(k) ?? 0) - (b.get(k) ?? 0));
	return sum / 2;
}

/**
 * How far the last LIFE_RECENT_DAYS days' mix of top paths moved from the LIFE_BASE_DAYS before: 0 (same) to 1. 0 when
 * within LIFE_OVER_NOISE times the baseline's own week-to-week wobble. Null with too few tracked days on either side.
 */
export function shift(days: Day[], s: LearnS, today: string, offClock: (path: string) => boolean = () => false): number | null {
	const usable = learnable(days, s, today).filter((d) => d.entries.some((e) => e.min > 0 && !offClock(e.shown)));
	const recentFrom = addDays(today, -LIFE_RECENT_DAYS);
	const baseFrom = addDays(recentFrom, -LIFE_BASE_DAYS);
	const recent = usable.filter((d) => d.date >= recentFrom && d.date < today);
	const base = usable.filter((d) => d.date >= baseFrom && d.date < recentFrom);
	if (recent.length < LIFE_MIN_RECENT || base.length < LIFE_MIN_BASE) return null;
	const b = mix(base, offClock);
	const moved = distance(mix(recent, offClock), b);
	const noises: number[] = [];
	for (let w = 0; w < Math.floor(LIFE_BASE_DAYS / 7); w++) {
		const a = addDays(recentFrom, -7 * (w + 1));
		const a7 = addDays(a, 7);
		const week = base.filter((d) => d.date >= a && d.date < a7);
		if (!week.length) continue;
		const set = new Set(week);
		noises.push(distance(mix(week, offClock), mix(base.filter((d) => !set.has(d)), offClock)));
	}
	const noise = noises.length ? noises.reduce((x, y) => x + y, 0) / noises.length : 0;
	return moved > noise * LIFE_OVER_NOISE ? moved : 0;
}

/** "Your days changed a lot since Jan 5. Learn from then on?": the offer that comes first after a change. */
export function freshOffer(from: string): SetupOffer | null {
	const d = parseYmd(from);
	if (!d) return null;
	return { id: `${FRESH_START}:${from}`, kind: FRESH_START, text: `Your days changed a lot since ${MONTHS[d.getMonth()]} ${d.getDate()}. Learn from then on?`, key: "learn-from", value: from, days: LIFE_RECENT_DAYS + LIFE_PAUSE_DAYS };
}

// ------------------------------------------------------------ Deciding

/** What a surface knows today. */
export interface Today {
	date: string;
	trackedDays: number;
	firstUse?: string;
	tipsOn?: boolean;
	learnFrom?: string;
	/** A day rated 2 or lower. */
	lowDay?: boolean;
	shift?: number | null;
	/** The phone (or another device) showed an offer today already (shared `offer-shown`). */
	elsewhere?: boolean;
}

/** True when an offer was shown today elsewhere (the shared `offer-shown` is today) and not by this device. */
export function shownElsewhere(s: Pick<Shared, "offerShown">, m: LearnedMemory, today: string): boolean {
	return !mayOffer(s, today) && !m.log.some((o) => o.last === today);
}

export interface OfferPick {
	offer: SetupOffer | null;
	memory: LearnedMemory;
	/** Offer ids to add to `declined-offers` (strong No). */
	decline: string[];
}

/** The group an offer belongs to: everything about one path, or one setting. A No quiets the whole group. */
export function group(o: SetupOffer): string {
	if (o.path && o.path.trim()) return "path:" + keyOf(o.path);
	if (o.key && o.key.trim()) return "set:" + o.key;
	return o.kind + ":" + offerId(o.target ?? "");
}

const same = (a: string, b: string) => offerId(a) === offerId(b);
const days = (a: string, b: string) => daysBetween(a, b);

function live(m: LearnedMemory, learnFrom: string): OfferLog[] {
	return m.log.filter((o) => !learnFrom || o.first >= learnFrom);
}

/** The back-off level now: each No one up, YES_TO_STEP_BACK Yes in a row one down. */
export function level(log: OfferLog[]): number {
	let lv = 0;
	let yes = 0;
	for (const o of log.filter((x) => x.answered).sort((a, b) => (a.answered < b.answered ? -1 : a.answered > b.answered ? 1 : 0))) {
		if (NO_LIKE.has(o.answer)) {
			lv = Math.min(lv + 1, BACK_OFF_DAYS.length);
			yes = 0;
		} else if (o.answer === YES) {
			yes++;
			if (yes >= YES_TO_STEP_BACK) {
				lv = Math.max(0, lv - 1);
				yes = 0;
			}
		}
	}
	return lv;
}

/** True when a kind is muted today: KIND_NO_TO_MUTE No on it (a strong No counts as both), the last recent. */
export function kindMuted(log: OfferLog[], kind: string, today: string): boolean {
	const nos = log.filter((o) => o.kind === kind && NO_LIKE.has(o.answer) && days(o.answered, today) < 365);
	const weight = nos.reduce((t, o) => t + (o.answer === REMOVED ? KIND_NO_TO_MUTE : 1), 0);
	if (!nos.length) return false;
	const last = nos.map((o) => o.answered).sort().pop()!;
	return weight >= KIND_NO_TO_MUTE && days(last, today) < KIND_MUTE_DAYS;
}

function groupMuted(log: OfferLog[], g: string, today: string): boolean {
	return log.some((o) => o.group === g && (o.answer === NO || o.answer === REMOVED) && days(o.answered, today) < GROUP_MUTE_DAYS);
}

/** The day rolls on: waiting offers past UNANSWERED_DAYS become No, old lines go. */
export function settle(m: LearnedMemory, today: string): LearnedMemory {
	let changed = false;
	const log = m.log
		.map((o) => {
			if (!o.answer && days(o.first, today) >= UNANSWERED_DAYS) {
				changed = true;
				return { ...o, answer: UNANSWERED, answered: today };
			}
			return o;
		})
		.filter((o) => {
			const keep = days(o.first, today) < KEEP_DAYS;
			if (!keep) changed = true;
			return keep;
		});
	return changed ? { ...m, log } : m;
}

/** True when an offer may show at all (not the day's limits): words, declines, mutes, repeats and strength. */
export function allowed(c: SetupOffer, m: LearnedMemory, liveLog: OfferLog[], today: string, declined: (id: string) => boolean): boolean {
	if (!wordsOk(c.text)) return false;
	if (declined(c.id) || declined(c.kind)) return false;
	if (kindMuted(liveLog, c.kind, today) || groupMuted(liveLog, group(c), today)) return false;
	const mine = m.log.filter((o) => same(o.id, c.id));
	if (mine.some((o) => o.answer === YES || o.answer === NO || o.answer === REMOVED)) return false;
	const gone = mine.filter((o) => o.answer === UNANSWERED || o.answer === DROPPED);
	if (gone.length) {
		if (gone.length > MAX_COMEBACKS) return false;
		if (c.days < Math.ceil(gone[gone.length - 1].evidence * REOFFER_GROWTH)) return false;
	}
	return TODAY_KINDS.has(c.kind) || c.days >= MIN_DAYS;
}

/** True when a new offer may show today: none today yet, under every cap, past the back-off and the run of No. */
export function roomToday(log: OfferLog[], liveLog: OfferLog[], today: string): boolean {
	if (log.filter((o) => o.last === today).length >= PER_DAY) return false;
	if (log.filter((o) => days(o.first, today) < 7).length >= PER_7) return false;
	if (log.filter((o) => days(o.first, today) < 30).length >= PER_30) return false;
	if (log.filter((o) => days(o.first, today) < 365).length >= PER_YEAR) return false;
	const answered = liveLog.filter((o) => o.answered && o.answer !== DROPPED).sort((a, b) => (a.answered < b.answered ? -1 : a.answered > b.answered ? 1 : 0));
	const streak: OfferLog[] = [];
	for (let i = answered.length - 1; i >= 0 && NO_LIKE.has(answered[i].answer); i--) streak.unshift(answered[i]);
	if (streak.length >= NO_STREAK_STOP && days(streak[streak.length - 1].answered, today) < NO_STREAK_REST_DAYS) return false;
	if (answered.length >= KIND_NO_TO_MUTE && !answered.some((o) => o.answer === YES) && days(answered[0].answered, today) >= ALL_NO_DAYS && days(answered[answered.length - 1].answered, today) < NO_STREAK_REST_DAYS) return false;
	const lv = level(liveLog);
	if (lv > 0) {
		const nos = liveLog.filter((o) => NO_LIKE.has(o.answer)).map((o) => o.answered).sort();
		if (!nos.length) return true;
		if (days(nos[nos.length - 1], today) < BACK_OFF_DAYS[lv - 1]) return false;
	}
	return true;
}

function shown(m: LearnedMemory, c: SetupOffer, today: string): LearnedMemory {
	return { ...m, log: [...m.log, { id: c.id, kind: c.kind, group: group(c), first: today, last: today, shows: 1, evidence: c.days, answer: "", answered: "" }] };
}

const kindRank = (k: string) => {
	const i = KIND_ORDER.indexOf(k);
	return i < 0 ? 99 : i;
};

/**
 * The one offer to show today from candidates, by every rule above. Call it each time a surface would show an offer
 * and keep the returned memory: the same offer stays all day, and answers come back through answer().
 */
export function pick(m0: LearnedMemory, cands: SetupOffer[], t: Today, declined: (id: string) => boolean): OfferPick {
	const today = t.date;
	let m = settle(m0, today);
	const learnFrom = t.learnFrom ?? "";
	if (t.tipsOn === false || t.elsewhere) return { offer: null, memory: m, decline: [] };
	const decline: string[] = [];

	// A big change in your days: quiet for a while, then Fresh start first.
	const sh = t.shift;
	if (sh !== null && sh !== undefined && sh > LIFE_SHIFT && (!m.lifeSeen || days(m.lifeSeen, today) >= LIFE_AGAIN_DAYS)) {
		const log = m.log.map((o) => (!o.answer ? { ...o, answer: DROPPED, answered: today } : o));
		return { offer: null, memory: { ...m, log, lifeSeen: today, pauseUntil: addDays(today, LIFE_PAUSE_DAYS), freshFrom: addDays(today, -LIFE_RECENT_DAYS) }, decline: [] };
	}
	if (m.pauseUntil && today < m.pauseUntil) return { offer: null, memory: m, decline: [] };

	// Set once, now offered again: it was taken back by hand. A strong No.
	for (const c of cands) {
		let idx = -1;
		for (let i = m.log.length - 1; i >= 0; i--)
			if (same(m.log[i].id, c.id) && m.log[i].answer === YES) {
				idx = i;
				break;
			}
		if (idx < 0) continue;
		const log = [...m.log];
		log[idx] = { ...log[idx], answer: REMOVED, answered: today };
		m = { ...m, log };
		decline.push(c.id);
	}

	const liveLog = live(m, learnFrom);
	const ok = cands.filter((c) => !decline.includes(c.id) && allowed(c, m, liveLog, today, declined));

	// The offer already showing: it stays while its evidence holds.
	let waiting = -1;
	for (let i = m.log.length - 1; i >= 0; i--)
		if (!m.log[i].answer) {
			waiting = i;
			break;
		}
	if (waiting >= 0) {
		const p = m.log[waiting];
		let c = ok.find((x) => same(x.id, p.id)) ?? null;
		if (!c && p.kind === FRESH_START) {
			const f = freshOffer(p.id.slice(p.id.indexOf(":") + 1));
			c = f && !declined(f.id) ? f : null;
		}
		if (!c) {
			const log = [...m.log];
			log[waiting] = { ...p, answer: DROPPED, answered: today };
			m = { ...m, log };
		} else {
			if (t.lowDay) return { offer: null, memory: m, decline };
			if (p.last !== today) {
				const log = [...m.log];
				log[waiting] = { ...p, last: today, shows: p.shows + 1 };
				m = { ...m, log };
			}
			return { offer: c, memory: m, decline };
		}
	}
	if (t.lowDay) return { offer: null, memory: m, decline };

	const start = [t.firstUse ?? "", learnFrom].filter(Boolean).sort().pop() ?? today;
	if (days(start, today) < QUIET_DAYS || t.trackedDays < QUIET_TRACKED_DAYS) return { offer: null, memory: m, decline };
	if (!roomToday(m.log, live(m, learnFrom), today)) return { offer: null, memory: m, decline };

	if (m.freshFrom) {
		const from = m.freshFrom;
		const f = freshOffer(from);
		m = { ...m, freshFrom: "" };
		if (f && !declined(f.id) && !declined(f.kind) && (!learnFrom || learnFrom < from) && !m.log.some((o) => same(o.id, f.id))) return { offer: f, memory: shown(m, f, today), decline };
	}

	const sorted = [...ok].sort((a, b) => b.days - a.days || kindRank(a.kind) - kindRank(b.kind));
	const c = sorted[0];
	if (!c) return { offer: null, memory: m, decline };
	return { offer: c, memory: shown(m, c, today), decline };
}

/** The answer to the offer showing: YES, NO, or REMOVED (Undo right after Yes). */
export function answer(m: LearnedMemory, id: string, ans: string, today: string): LearnedMemory {
	let i = -1;
	for (let k = m.log.length - 1; k >= 0; k--) {
		const o = m.log[k];
		if (same(o.id, id) && (!o.answer || (ans === REMOVED && o.answer === YES))) {
			i = k;
			break;
		}
	}
	if (i < 0) return m;
	const log = [...m.log];
	log[i] = { ...log[i], answer: ans, answered: today };
	return { ...m, log };
}

/** The shared setting a Yes on a setting offer writes: [field, value], or null for one that is not a setting. */
export function acceptSetting(o: SetupOffer, s: Shared): Partial<Shared> | null {
	const key = o.key ?? "";
	const value = o.value ?? "";
	const m = /^awake-(mon|tue|wed|thu|fri|sat|sun)$/.exec(key);
	if (m) return { awakeDays: { ...s.awakeDays, [m[1] as Weekday]: value } };
	switch (key) {
		case "awake": {
			const [a, b] = awakeMinutes(value);
			return a === 0 && b === DAY ? null : { awake: value };
		}
		case "min-entry":
			return [1, 2, 5].includes(Number(value)) ? { minEntry: Number(value) } : null;
		case "break-after":
			return [60, 90, 120].includes(Number(value)) ? { breakAfter: Number(value) } : null;
		case DAY_START_KIND: {
			const c = cleanDayStart(value);
			return c ? { dayStarts: c } : null;
		}
		case "learn-from":
			return parseYmd(value) ? { learnFrom: value } : null;
	}
	return null;
}

/** Adds a declined id to the shared list (for a No, so the phone never asks it either). */
export function declined(s: Shared, id: string): string[] {
	return declineOffer(s.declinedOffers, id);
}

/** Fresh start's row value: "Learning from Jan 5", or "All days" with no `learn-from`. */
export function freshWords(learnFrom: string): string {
	const d = parseYmd(learnFrom);
	return d ? `Learning from ${MONTHS[d.getMonth()]} ${d.getDate()}` : "All days";
}

/** Fresh start can be undone for a day after it was set. */
export const FRESH_UNDO_MS = 24 * 60 * 60 * 1000;

export function canUndoFresh(setAt: number, now: number): boolean {
	return setAt > 0 && now - setAt >= 0 && now - setAt < FRESH_UNDO_MS;
}

/** The memory as read back from data.json: anything unreadable is left out, never a crash. */
export function memoryOf(v: unknown): LearnedMemory {
	if (!v || typeof v !== "object") return EMPTY_MEMORY;
	const o = v as Record<string, unknown>;
	const str = (x: unknown) => (typeof x === "string" ? x : "");
	const log = Array.isArray(o["log"])
		? (o["log"] as Record<string, unknown>[])
				.filter((x) => x && typeof x.id === "string" && typeof x.first === "string")
				.map((x) => ({ id: str(x.id), kind: str(x.kind), group: str(x.group), first: str(x.first), last: str(x.last) || str(x.first), shows: typeof x.shows === "number" ? x.shows : 1, evidence: typeof x.evidence === "number" ? x.evidence : 0, answer: str(x.answer), answered: str(x.answered) }))
		: [];
	return { log, pauseUntil: str(o["pauseUntil"]), lifeSeen: str(o["lifeSeen"]), freshFrom: str(o["freshFrom"]) };
}

/**
 * What a Yes changed and where it lives now, for the offer's row after Yes (ObsiTime's offerHome, with Hours' own
 * places: a path's menu and Settings › Hours).
 */
export function offerDone(o: SetupOffer): string {
	const leaf = leafOf(o.path ?? "") || (o.path ?? "");
	const menu = `Change it in ${leaf}'s menu.`;
	switch (o.kind) {
		case COUNTS_FOR: return `${leaf} counts for ${leafOf(o.target ?? "") || o.target}. ${menu}`;
		case OFF_CLOCK_KIND: return `${leaf} is off the clock. ${menu}`;
		case ASK_KIND: return `${leaf} asks for details. ${menu}`;
		case GOAL_KIND: return `Goal set. ${menu}`;
		case DAILY_TASK_KIND: return `Daily task added. ${menu}`;
		case FLOOR_KIND: return `Minimum set. ${menu}`;
		case ALONGSIDE_KIND: return `${leaf} runs alongside. ${menu}`;
		case DAYS_OFF: return "Days off set. In Settings › Hours.";
		case DAY_START_KIND: return "Day start set. In Settings › Hours.";
		case FRESH_START: return "Learning from then on. In Settings › Hours.";
		default: return "Set. In Settings › Hours.";
	}
}
