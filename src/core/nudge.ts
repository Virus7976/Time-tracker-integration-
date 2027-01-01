/**
 * "Nothing tracked": a quiet reminder when no timer runs on any device while you are at the computer.
 *
 * Copied from proven trackers, not guessed:
 * - Toggl Track's "Remind me to track time" (off by default, after N minutes with no timer, only while you are
 *   active) and its idle detection (no nag when you are away).
 * - TimeTagger's and Kimai's habit of suggesting what to start rather than only scolding: the button names a
 *   real path (the plan block now, an open goal, or what you usually start at this hour).
 * - One soft sound, once, if the notice is ignored: like a calendar alert, never a loop.
 *
 * Everything here is pure so it can be tested; main.ts reads the vault and the clock and passes the facts in.
 */
import { duration, hhmm } from "./time";

export type NudgeMode = "off" | "notice" | "sound";

export interface NudgePrefs {
	nudge: NudgeMode;
	/** Minutes with nothing running before the first notice, and between notices. */
	nudgeAfter: number;
	/** Minutes a notice may be ignored before the sound plays (mode "sound"). */
	nudgeSoundAfter: number;
	/** 0..100. */
	nudgeVolume: number;
	/** Always the same short sentence. */
	nudgePlain: boolean;
	/** The phrasings shown last, newest last, so the next one differs. */
	nudgeRecent: number[];
	/** No notice before this moment (ms): "Not now (1h)". */
	nudgeSnooze: number;
}

/** Off for new installs: a reminder nobody asked for is the most annoying default there is (Toggl ships it off too). */
export const DEFAULT_NUDGE: NudgePrefs = { nudge: "off", nudgeAfter: 20, nudgeSoundAfter: 5, nudgeVolume: 40, nudgePlain: false, nudgeRecent: [], nudgeSnooze: 0 };

export const AFTER_CHOICES = [10, 15, 20, 30, 45, 60];
export const SOUND_AFTER_CHOICES = [2, 5, 8];
/** How long a notice stays (Jake's rule: no notice stays forever). The sound must come before it goes. */
export const NUDGE_SHOWS_MS = 10 * 60000;
/** Input in the window within this long counts as "at the computer". */
export const ACTIVE_MS = 5 * 60000;
/** Phrasings remembered so the next notice reads differently. */
export const RECENT_KEEP = 4;

/** Old or hand-edited plugin data: anything odd falls back to the default. */
export function fitNudge(o: Record<string, unknown>): NudgePrefs {
	const d = DEFAULT_NUDGE;
	const num = (k: string, ok: (n: number) => boolean, def: number) => (typeof o[k] === "number" && Number.isFinite(o[k]) && ok(o[k]) ? o[k] : def);
	const mode = o["nudge"];
	return {
		nudge: mode === "notice" || mode === "sound" ? mode : "off",
		nudgeAfter: num("nudgeAfter", (n) => AFTER_CHOICES.includes(n), d.nudgeAfter),
		nudgeSoundAfter: num("nudgeSoundAfter", (n) => SOUND_AFTER_CHOICES.includes(n), d.nudgeSoundAfter),
		nudgeVolume: Math.round(num("nudgeVolume", (n) => n >= 0 && n <= 100, d.nudgeVolume)),
		nudgePlain: typeof o["nudgePlain"] === "boolean" ? o["nudgePlain"] : d.nudgePlain,
		nudgeRecent: Array.isArray(o["nudgeRecent"]) ? (o["nudgeRecent"] as unknown[]).filter((x): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0).slice(-RECENT_KEEP) : [],
		nudgeSnooze: num("nudgeSnooze", (n) => n >= 0, 0),
	};
}

/** "06:30-22:30" (the phone's awake hours, shared) → true when `minute` is inside. Wraps past midnight. Unreadable = always awake. */
export function isAwake(awake: string, minute: number): boolean {
	const m = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/.exec(awake ?? "");
	if (!m) return true;
	const a = Number(m[1]) * 60 + Number(m[2]), b = Number(m[3]) * 60 + Number(m[4]);
	if (a > 1440 || b > 1440 || a === b) return true;
	return a < b ? minute >= a && minute < b : minute >= a || minute < b;
}

/** The facts main.ts gathers before a notice may show. */
export interface NudgeFacts {
	now: number;
	mode: NudgeMode;
	/** Minutes before the first notice. */
	after: number;
	/** A timer runs on any device (read from the note, which the phone writes too). */
	running: boolean;
	/** Ever tracked anything (the last six weeks or today). Someone who never started a timer is never nagged. */
	everTracked: boolean;
	/** The last key, click or scroll in the window, or its gaining focus (ms). */
	lastActive: number;
	/** Since when nothing has run (ms): the last stop here, the last entry's end, or when Obsidian opened. */
	idleSince: number;
	/** The last notice of this kind (ms), 0 = none. */
	lastShown: number;
	snoozeUntil: number;
	dayOff: boolean;
	awake: boolean;
	/** Another Hours notice shows: never stack. */
	otherNotice: boolean;
}

export type NudgeVerdict = "show" | "wait";

/** May the "Nothing tracked" notice show now? */
export function nudgeDue(f: NudgeFacts): NudgeVerdict {
	if (f.mode === "off" || f.running || !f.everTracked || f.dayOff || !f.awake || f.otherNotice) return "wait";
	if (f.now < f.snoozeUntil) return "wait";
	if (f.now - f.lastActive > ACTIVE_MS) return "wait";
	const gap = f.after * 60000;
	if (f.now - f.idleSince < gap) return "wait";
	// Ignored or answered "later" by letting it go: the next one waits another full gap after the last one.
	if (f.lastShown && f.now - f.lastShown < gap) return "wait";
	return "show";
}

/** Should the one soft sound play now for a notice shown at `shownAt`? */
export function soundDue(o: { now: number; mode: NudgeMode; shownAt: number; soundAfter: number; stillShowing: boolean; played: boolean; running: boolean }): boolean {
	if (o.mode !== "sound" || o.played || !o.stillShowing || o.running || !o.shownAt) return false;
	return o.now - o.shownAt >= o.soundAfter * 60000;
}

/** What the Start button offers, best first. */
export interface Suggestion {
	path: string;
	/** "planned", "goal" or "usual". */
	kind: "planned" | "goal" | "usual";
	/** "planned 14:00", "1h 20m left today", "usually 14:05". */
	why: string;
}

/** The plan block now first, then an open goal, then the usual habit at this hour. */
export function pickSuggestion(o: { planned: { path: string; start: number } | null; goals: { path: string; left: number }[]; usual: { path: string; why: string } | null }): Suggestion | null {
	if (o.planned) return { path: o.planned.path, kind: "planned", why: `planned ${hhmm(o.planned.start)}` };
	const g = o.goals.find((x) => x.left > 0);
	if (g) return { path: g.path, kind: "goal", why: `${duration(g.left)} left today` };
	if (o.usual) return { path: o.usual.path, kind: "usual", why: o.usual.why || "usual now" };
	return null;
}

export interface PhraseFacts {
	/** Minute of day nothing has run since. */
	since: number;
	/** Minutes with nothing running. */
	idle: number;
	/** Minutes tracked today. */
	today: number;
	suggestion: Suggestion | null;
}

type Phrase = (f: PhraseFacts) => string | null;

/** The pool. 0 is the plain one. Each returns null when it needs a fact that is missing. No em-dashes. */
export const PHRASES: Phrase[] = [
	(f) => `Nothing tracked since ${hhmm(f.since)}.`,
	(f) => `${duration(f.idle)} untracked so far. What are you on?`,
	(f) => `No timer since ${hhmm(f.since)}. Track what you are doing?`,
	(f) => (f.suggestion?.kind === "planned" ? `Planned now: ${f.suggestion.path}. Nothing runs yet.` : null),
	(f) => (f.suggestion?.kind === "usual" ? `You usually start ${f.suggestion.path} about now.` : null),
	(f) => (f.suggestion?.kind === "goal" ? `${f.suggestion.path} has ${f.suggestion.why}.` : null),
	(f) => (f.suggestion ? `On ${f.suggestion.path}? The clock is off since ${hhmm(f.since)}.` : null),
	(f) => (f.today > 0 ? `${duration(f.today)} tracked today, nothing since ${hhmm(f.since)}.` : null),
	(f) => `Quiet since ${hhmm(f.since)}. One click starts a timer.`,
	(f) => `Still untracked: ${duration(f.idle)}.`,
	(f) => `The day keeps going, the timer does not. Since ${hhmm(f.since)}.`,
];

/**
 * The phrasing for this notice: one that has the facts it needs and is not among the last few shown.
 * `rand` in [0,1) picks among the rest. Returns its index (to remember) and its text.
 */
export function pickPhrase(f: PhraseFacts, recent: number[], plain: boolean, rand: number = Math.random()): { index: number; text: string } {
	if (plain) return { index: 0, text: PHRASES[0](f)! };
	const ok = PHRASES.map((p, i) => ({ i, t: p(f) })).filter((x): x is { i: number; t: string } => x.t !== null);
	const fresh = ok.filter((x) => !recent.includes(x.i));
	// All shown lately (few facts): the one shown longest ago.
	const pool = fresh.length ? fresh : [ok.sort((a, b) => recent.indexOf(a.i) - recent.indexOf(b.i))[0]];
	const pick = pool[Math.min(pool.length - 1, Math.floor(Math.max(0, rand) * pool.length))];
	return { index: pick.i, text: pick.t };
}

/** `recent` with `index` added last, at most RECENT_KEEP long. */
export function remember(recent: number[], index: number): number[] {
	return [...recent.filter((i) => i !== index), index].slice(-RECENT_KEEP);
}
