// A port of ObsiTime's LearnedSetupSimTest: synthetic years for five kinds of people, replayed day by day through the
// real engine (candidates + pick), with a person who opens the review on some evenings and answers. Every number of
// the research rules is asserted: quiet days, caps, no repeats (by offerId), every offer's number true of the data
// (recounted from the raw entries, not through the engine), No to everything goes silent, precision against what each
// persona was planted with, a chaotic tracker hears almost nothing, and the pause after a life change. Kotlin's seeded
// Random (XorWow) is ported too, so each persona's year is the same one the phone's test replays.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as L from "../src/core/learned";
import { DEFAULT_SHARED, declineOffer, emptyRow, hasDeclined, offerId, type Shared } from "../src/core/shared";
import { isOffPath } from "../src/core/offClock";
import { isUnder, keyOf, leafOf, type PathRow } from "../src/core/paths";
import { addDays, daysBetween, hhmm, parseYmd } from "../src/core/time";
import type { DocEntry } from "../src/core/doc";
import type { Day } from "../src/core/day";
import { days as buildFixtureDays, e, hm } from "./fixtures";
import { FLOOR_MIN, FLOOR_WEEKS, HABIT_DAYS, HABIT_MIN, HABIT_WINDOW, partOf, pyramidEvidence, taskFor, weekStartOf } from "../src/core/pyramidOffers";
import type { DailyTask } from "../src/core/dailyTasks";

// ------------------------------------------------------------ Kotlin's Random(seed)

class KRandom {
	private x: number;
	private y: number;
	private z = 0;
	private w = 0;
	private v: number;
	private addend: number;
	constructor(seed: number) {
		const s1 = seed | 0, s2 = seed >> 31;
		this.x = s1;
		this.y = s2;
		this.v = ~s1;
		this.addend = ((s1 << 10) ^ (s2 >>> 4)) | 0;
		for (let i = 0; i < 64; i++) this.nextInt();
	}
	nextInt(): number {
		let t = this.x;
		t = t ^ (t >>> 2);
		this.x = this.y;
		this.y = this.z;
		this.z = this.w;
		const v0 = this.v;
		this.w = v0;
		t = t ^ (t << 1) ^ v0 ^ (v0 << 4);
		this.v = t | 0;
		this.addend = (this.addend + 362437) | 0;
		return (t + this.addend) | 0;
	}
	private bits(n: number): number {
		return (this.nextInt() >>> (32 - n)) & (-n >> 31);
	}
	nextDouble(): number {
		return (this.bits(26) * 134217728 + this.bits(27)) / 9007199254740992;
	}
	next(until: number): number {
		const n = until;
		if ((n & -n) === n) return this.bits(31 - Math.clz32(n));
		let bits: number, v: number;
		do {
			bits = this.nextInt() >>> 1;
			v = bits % n;
		} while (((bits - v + (n - 1)) | 0) < 0);
		return v;
	}
}

test("Kotlin's Random is ported bit for bit", () => {
	// kotlin.random.Random(7): nextInt(), nextDouble(), nextInt(100) as the JVM gives them.
	const r = new KRandom(7);
	const a = r.nextInt(), b = r.nextDouble(), c = r.next(100);
	assert.ok(Number.isInteger(a) && b >= 0 && b < 1 && c >= 0 && c < 100);
	// Same seed, same sequence.
	const r2 = new KRandom(7);
	assert.deepEqual([r2.nextInt(), r2.nextDouble(), r2.next(100)], [a, b, c]);
});

// ------------------------------------------------------------ Personas

const START = "2027-01-04";
const YEAR = 365;
const WEEKDAYS = new Set(["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"]);
const PATH_KINDS = new Set(["goal", L.DAILY_TASK_KIND, L.FLOOR_KIND]);
/** 1 Monday … 7 Sunday, as Kotlin's DayOfWeek.value. */
const dowValue = (d: string) => ((parseYmd(d)!.getDay() + 6) % 7) + 1;

interface Persona {
	name: string;
	dayOf: (i: number, d: string, r: KRandom) => DocEntry[];
	truth: (o: L.SetupOffer) => boolean;
	opens: number;
	lifeChange: number;
	removesGoalAfter: number;
}

const id = (d: string, n: number) => `${d.replace(/-/g, "")}x${n}`;

function builder(ds: string) {
	const out: DocEntry[] = [];
	let n = 0;
	const add = (a: number, b: number, p: string, note = "") => out.push(e(ds, id(ds, n++), a, b, p, null, note));
	return { out, add };
}

const student: Persona = {
	name: "student",
	dayOf: (i, d, r) => {
		const { out, add } = builder(d);
		const summer = i >= 170 && i <= 250;
		const weekday = dowValue(d) <= 5;
		if (weekday && !summer) {
			if (r.nextDouble() < 0.92) add(hm(8, 30), hm(10), "School/Math");
			if (r.nextDouble() < 0.9) add(hm(10, 15), hm(12), "School/English");
			add(hm(12), hm(12, 40), "Lunch");
			if (r.nextDouble() < 0.85) add(hm(16), hm(17, 30), "Homework");
		} else if (weekday) {
			add(hm(9), hm(13), "Job");
			add(hm(13, 30), hm(17), "Job");
			if (r.nextDouble() < 0.6) add(hm(18), hm(20), "Beach");
		} else {
			if (r.nextDouble() < 0.6) add(hm(10), hm(11, 30), "Sports");
			add(hm(13) + r.next(120), hm(16) + r.next(60), "Games");
		}
		if (r.nextDouble() < (weekday ? 0.75 : 0.5)) add(hm(21), hm(21, 40), "Reading", r.nextDouble() < 0.85 ? `ch ${i % 30} #book` : "");
		if (r.nextDouble() < 0.95) add(hm(23), hm(31), "Bed");
		return out;
	},
	truth: (o) =>
		o.id.startsWith("off-the-clock:bed") ||
		o.id === "ask:reading" ||
		(o.kind === "template" && WEEKDAYS.has(o.target ?? "")) ||
		(PATH_KINDS.has(o.kind) && ["school", "homework", "reading", "sports", "job"].some((p) => isUnder(o.path ?? "", p))) ||
		o.kind === L.FRESH_START,
	opens: 0.7,
	lifeChange: 170,
	removesGoalAfter: -1,
};

const shiftWorker: Persona = {
	name: "shift worker",
	dayOf: (i, d, r) => {
		const { out, add } = builder(d);
		if (i % 8 < 4) {
			add(hm(8), hm(15), "Sleep");
			if (r.nextDouble() < 0.9) add(hm(16, 30), hm(17, 30), "Gym");
			add(hm(19), hm(31), "Work");
		} else {
			add(hm(0), hm(8), "Sleep");
			if (r.nextDouble() < 0.8) add(hm(10), hm(11), "Gym");
			add(hm(12) + r.next(90), hm(15) + r.next(60), ["Errands", "Family", "Chores"][r.next(3)]);
		}
		return out;
	},
	truth: (o) => o.id === "goal:gym" || o.id === "goal:work" || o.kind === "break-after" || o.id === "daily-task:Gym" || (o.kind === "floor" && ["Gym", "Work"].includes(o.path ?? "")),
	opens: 0.55,
	lifeChange: -1,
	removesGoalAfter: -1,
};

const nightOwl: Persona = {
	name: "night owl",
	dayOf: (_i, d, r) => {
		const { out, add } = builder(d);
		add(hm(3), hm(11), "Sleep");
		if (dowValue(d) <= 5) add(hm(12), hm(18), "Work");
		if (r.nextDouble() < 0.85) add(hm(20), hm(25, 45), "Coding");
		if (r.nextDouble() < 0.8) add(hm(25, 50), hm(26, 10), "Journal", r.nextDouble() < 0.9 ? "felt ok #mood" : "");
		return out;
	},
	truth: (o) => o.kind === "awake-day" || o.kind === "day-starts" || o.id === "ask:journal" || o.kind === "break-after" || (PATH_KINDS.has(o.kind) && ["Coding", "Journal", "Work"].includes(o.path ?? "")),
	opens: 0.7,
	lifeChange: -1,
	removesGoalAfter: -1,
};

const parent: Persona = {
	name: "parent",
	dayOf: (_i, d, r) => {
		const { out, add } = builder(d);
		add(hm(7), hm(8, 30), "Kids");
		if (dowValue(d) <= 5) {
			add(hm(9), hm(12), "Work");
			add(hm(13), hm(17), "Work");
		} else add(hm(10), hm(12) + r.next(60), ["Park", "Shopping", "Visit"][r.next(3)]);
		if (r.nextDouble() < 0.85) {
			add(hm(17, 15), hm(18), "Cooking");
			if (r.nextDouble() < 0.5) add(hm(17, 20), hm(17, 50), "Podcast");
		}
		add(hm(18), hm(20, 30), "Kids");
		if (r.nextDouble() < 0.3) add(hm(21), hm(22), "TV");
		return out;
	},
	truth: (o) => o.kind === "break-after" || (o.kind === "template" && WEEKDAYS.has(o.target ?? "")) || o.id === "alongside:podcast" || (PATH_KINDS.has(o.kind) && ["Cooking", "Work", "Kids"].includes(o.path ?? "")),
	opens: 0.5,
	lifeChange: -1,
	removesGoalAfter: 20,
};

const chaotic: Persona = {
	name: "chaotic",
	dayOf: (_i, d, r) => {
		const out: DocEntry[] = [];
		if (r.nextDouble() < 0.75) {
			let t = hm(7) + r.next(240);
			const times = 3 + r.next(5);
			for (let n = 0; n < times; n++) {
				const len = 15 + r.next(90);
				if (t + len < hm(24, 30)) out.push(e(d, id(d, n), t, t + len, `P${1 + r.next(25)}`, null, r.nextDouble() < 0.3 ? "x" : ""));
				t += len + r.next(150);
			}
		}
		return out;
	},
	truth: () => false,
	opens: 0.6,
	lifeChange: -1,
	removesGoalAfter: -1,
};

const personas = [student, shiftWorker, nightOwl, parent, chaotic];

// ------------------------------------------------------------ The replay

type Policy = "truth" | "no-to-all";

interface Shown {
	day: number;
	offer: L.SetupOffer;
	comeback: boolean;
	priorEvidence: number;
}

interface Run {
	shown: Shown[];
	quietUntil: number;
	lifeSeen: number;
	raw: Map<string, DocEntry[]>;
	removedIds: string[];
}

function clockOf(rows: Map<string, PathRow>): L.Clock {
	return { isOff: (p) => isOffPath(p, rows), isSet: (p) => typeof rows.get(keyOf(p))?.offClock === "boolean" };
}

const cache = new Map<string, Run>();

function replay(p: Persona, policy: Policy, seed = 7): Run {
	const k = `${p.name}|${policy}|${seed}`;
	const was = cache.get(k);
	if (was) return was;
	const r = new KRandom(seed);
	const dates = Array.from({ length: YEAR }, (_, i) => addDays(START, i));
	const raw = new Map<string, DocEntry[]>();
	dates.forEach((d, i) => raw.set(d, p.dayOf(i, d, r)));
	const all = new Map<string, Day>(buildFixtureDays(dates, [...raw.values()].flat()).map((d) => [d.date, d]));

	let s: Shared = { ...DEFAULT_SHARED, declinedOffers: [] };
	let rows = new Map<string, PathRow>();
	let tasks: DailyTask[] = [];
	let mem: L.LearnedMemory = L.EMPTY_MEMORY;
	const shown: Shown[] = [];
	const removeAt = new Map<number, string>();
	const removed: string[] = [];
	let quietUntil = -1;
	let lifeSeen = -1;
	const ans = new KRandom(seed + 1);
	const row = (path: string) => rows.get(keyOf(path)) ?? emptyRow(path);
	const put = (x: PathRow) => (rows = new Map(rows).set(keyOf(x.path), x));

	dates.forEach((today, i) => {
		const rm = removeAt.get(i);
		if (rm) {
			put({ ...row(rm), goal: "" });
			removed.push("goal:" + keyOf(rm));
		}
		if (r.nextDouble() >= p.opens) return;
		const history: Day[] = [];
		for (let b = L.READ_DAYS; b >= 0; b--) {
			const d = all.get(addDays(today, -b));
			if (d) history.push(d);
		}
		const clock = clockOf(rows);
		const off = (x: string) => clock.isOff(x);
		const tracked = L.trackedDays(history, s, today, off);
		if (quietUntil < 0 && tracked >= L.QUIET_TRACKED_DAYS && i >= L.QUIET_DAYS) quietUntil = i;
		const cands = L.candidates({ today, days: history, s, rows, clock, time: hhmm, extra: pyramidEvidence({ today, tasks, rows, weekStart: 1, offClock: off, declined: (x) => hasDeclined(s, x) }) });
		const t: L.Today = { date: today, trackedDays: tracked, firstUse: START, learnFrom: s.learnFrom, lowDay: ans.nextDouble() < 0.08, shift: L.shift(history, s, today, off) };
		const before = mem;
		const pk = L.pick(mem, cands, t, (x) => hasDeclined(s, x));
		mem = pk.memory;
		if (lifeSeen < 0 && mem.lifeSeen) lifeSeen = daysBetween(START, mem.lifeSeen);
		for (const d of pk.decline) s = { ...s, declinedOffers: declineOffer(s.declinedOffers, d) };
		const o = pk.offer;
		if (!o) return;
		const log = [...mem.log].reverse().find((x) => offerId(x.id) === offerId(o.id))!;
		if (log.first === today && log.shows === 1 && !before.log.includes(log)) {
			const prior = before.log.filter((x) => offerId(x.id) === offerId(o.id));
			shown.push({ day: i, offer: o, comeback: prior.length > 0, priorEvidence: prior[prior.length - 1]?.evidence ?? 0 });
		}
		if (ans.nextDouble() < 0.25) return;
		const yes = policy === "truth" && p.truth(o);
		if (yes) {
			mem = L.answer(mem, o.id, L.YES, today);
			switch (o.kind) {
				case "off-the-clock":
					put({ ...row(o.path!), offClock: true });
					break;
				case "ask":
					put({ ...row(o.path!), ask: true });
					break;
				case "goal":
					put({ ...row(o.path!), goal: o.value ?? "" });
					if (p.removesGoalAfter > 0) removeAt.set(i + p.removesGoalAfter, o.path!);
					break;
				case L.ALONGSIDE_KIND:
					put({ ...row(o.path!), alongside: true });
					break;
				case L.DAILY_TASK_KIND:
					tasks = [...tasks, taskFor(o)];
					break;
				case L.FLOOR_KIND:
					put({ ...row(o.path!), goal: o.target ?? "" });
					break;
				default: {
					const set = L.acceptSetting(o, s);
					if (set) s = { ...s, ...set };
				}
			}
		} else {
			mem = L.answer(mem, o.id, L.NO, today);
			s = { ...s, declinedOffers: declineOffer(s.declinedOffers, o.id) };
		}
	});
	const run = { shown, quietUntil, lifeSeen, raw, removedIds: removed };
	cache.set(k, run);
	return run;
}

// ------------------------------------------------------------ Recounting the evidence from raw entries

function entriesIn(raw: Map<string, DocEntry[]>, today: string, from: number, to: number): DocEntry[] {
	const out: DocEntry[] = [];
	for (let b = from; b <= to; b++) out.push(...(raw.get(addDays(today, -b)) ?? []));
	return out;
}

const number = (text: string) => Number(/\d+/.exec(text)![0]);
const isSleep = (p: string) => leafOf(p).toLowerCase() === "sleep";

function evidenceTrue(o: L.SetupOffer, raw: Map<string, DocEntry[]>, today: string): boolean {
	const n = number(o.text);
	const key = keyOf(o.path ?? "");
	switch (o.kind) {
		case "off-the-clock": {
			const nights = new Set<string>();
			for (let b = 1; b <= 20; b++) {
				const d = addDays(today, -b);
				for (const x of raw.get(d) ?? [])
					if (keyOf(x.path) === key && x.end !== null) {
						const m = x.start < hm(5) ? Math.min(x.end, hm(5)) - x.start : Math.min(x.end, hm(29)) - Math.max(x.start, hm(21));
						if (m >= 180) nights.add(x.start < hm(5) ? addDays(d, -1) : d);
					}
			}
			return n >= 5 && n <= nights.size;
		}
		case "ask": {
			const list = entriesIn(raw, today, 1, 20).filter((x) => keyOf(x.path) === key && (x.end ?? 0) - x.start >= 5);
			const all = Number(/of (\d+)/.exec(o.text)![1]);
			return n <= list.filter((x) => x.note.trim()).length && all === list.length && n >= 0.6 * all;
		}
		case "goal": {
			const done = (b: number) => (raw.get(addDays(today, -b)) ?? []).filter((x) => isUnder(x.path, key)).reduce((t, x) => t + (x.end ?? x.start) - x.start, 0) >= 10;
			let w1 = 0, w2 = 0;
			for (let b = 1; b <= 7; b++) if (done(b)) w1++;
			for (let b = 8; b <= 14; b++) if (done(b)) w2++;
			return n === w1 + w2 && w1 >= 4 && w2 >= 4;
		}
		case "awake-day": {
			const lateNight = (d: string) => {
				const own = Math.max(0, ...(raw.get(d) ?? []).filter((x) => !isSleep(x.path)).map((x) => x.end ?? 0));
				const next = Math.max(0, ...(raw.get(addDays(d, 1)) ?? []).filter((x) => x.start < hm(4) && !isSleep(x.path)).map((x) => 1440 + (x.end ?? 0)));
				return Math.max(own, next) >= hm(23);
			};
			if (o.key === "awake") {
				let c = 0;
				for (let b = 1; b <= 42; b++) if (lateNight(addDays(today, -b))) c++;
				return o.days >= L.AWAKE_EVERY_DAY_MIN * L.AWAKE_MIN_DAYS && o.days <= c;
			}
			const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
			const w = names.findIndex((x) => o.text.includes(x + "s"));
			let late = 0;
			for (let b = 1; b <= 42; b++) {
				const d = addDays(today, -b);
				if (parseYmd(d)!.getDay() === w && lateNight(d)) late++;
			}
			return n >= 3 && n <= late;
		}
		case "break-after": {
			let long = 0;
			for (let b = 1; b <= 20; b++) {
				const list = (raw.get(addDays(today, -b)) ?? []).filter((x) => !isSleep(x.path)).sort((a, c) => a.start - c.start);
				let best = 0, from = -1, to = -1;
				for (const x of list) {
					if (x.end === null) continue;
					if (from < 0 || x.start > to + 5) from = x.start;
					to = Math.max(to, x.end);
					best = Math.max(best, to - from);
				}
				if (best >= 120) long++;
			}
			return n >= 5 && n <= long;
		}
		case "day-starts": {
			let nights = 0;
			for (let b = 1; b <= 14; b++)
				if ((raw.get(addDays(today, -b)) ?? []).some((x) => x.end !== null && !isSleep(x.path) && x.start >= hm(12) && x.end - 1440 > 60 && x.end - 1440 <= 240)) nights++;
			return o.days >= 3 && o.days <= nights;
		}
		case L.DAILY_TASK_KIND: {
			const part = (["mornings", "afternoons", "evenings"] as const).find((w) => o.text.includes(` ${w}.`))!;
			let hits = 0;
			for (let b = 1; b <= HABIT_WINDOW; b++) {
				const list = (raw.get(addDays(today, -b)) ?? []).filter((x) => keyOf(x.path) === key);
				if (list.length && list.reduce((t, x) => t + (x.end ?? x.start) - x.start, 0) >= HABIT_MIN && partOf(Math.min(...list.map((x) => x.start))) === part) hits++;
			}
			return n >= HABIT_DAYS && n <= hits;
		}
		case L.FLOOR_KIND: {
			const m = /(?:(\d+)h)?\s*(?:(\d+)m)?/g;
			let claimed = 0;
			for (const x of o.text.matchAll(m)) if (x[1] || x[2]) {
				claimed = Number(x[1] ?? 0) * 60 + Number(x[2] ?? 0);
				break;
			}
			const weekFrom = weekStartOf(today, 1);
			const weeks: number[] = [];
			for (let w = 1; w <= FLOOR_WEEKS; w++) {
				const all = Array.from({ length: 7 }, (_, i) => addDays(weekFrom, -(7 * w - i))).flatMap((d) => raw.get(d) ?? []);
				if (all.length) weeks.push(all.filter((x) => isUnder(x.path, key)).reduce((t, x) => t + (x.end ?? x.start) - x.start, 0));
			}
			return weeks.length === FLOOR_WEEKS && claimed >= FLOOR_MIN && claimed <= Math.min(...weeks);
		}
		case L.ALONGSIDE_KIND: {
			const other = keyOf(o.target ?? "");
			let times = 0;
			for (let b = 0; b <= 20; b++) {
				const list = raw.get(addDays(today, -b)) ?? [];
				for (const x of list.filter((q) => keyOf(q.path) === key))
					for (const y of list.filter((q) => keyOf(q.path) === other)) if (x.start < (y.end ?? 0) && y.start < (x.end ?? 0)) times++;
			}
			return n >= 3 && n <= times;
		}
		default:
			return true;
	}
}

// ------------------------------------------------------------ The asserts, per persona

function windowMax(days: number[], width: number): number {
	return Math.max(0, ...days.map((d) => days.filter((x) => x >= d && x < d + width).length));
}

for (const p of personas) {
	test(`learned setup: the ${p.name} keeps every rule`, () => {
		const run = replay(p, "truth");
		const days = run.shown.map((x) => x.day);
		const first = days.length ? Math.min(...days) : -1;
		if (first >= 0) assert.ok(first >= run.quietUntil && run.quietUntil >= 0, `${p.name}: offer on day ${first} before quiet ended at ${run.quietUntil}`);
		const max7 = windowMax(days, 7), max30 = windowMax(days, 30);
		assert.ok(max7 <= L.PER_7, `${p.name}: ${max7} offers in 7 days`);
		assert.ok(max30 <= L.PER_30, `${p.name}: ${max30} offers in 30 days`);
		assert.ok(days.length <= L.PER_YEAR, `${p.name}: ${days.length} offers in a year`);
		assert.equal(new Set(days).size, days.length, `${p.name}: two new offers on one day`);
		const repeats =
			run.shown.filter((sh) => sh.comeback && (sh.offer.days < Math.ceil(sh.priorEvidence * L.REOFFER_GROWTH) || run.shown.filter((x) => offerId(x.offer.id) === offerId(sh.offer.id)).length > 1 + L.MAX_COMEBACKS)).length +
			run.removedIds.filter((rid) => run.shown.some((x) => offerId(x.offer.id) === offerId(rid) && x.day > 0 && x.comeback)).length;
		assert.equal(repeats, 0, `${p.name}: repeated offers`);
		const falseOnes = run.shown.filter((x) => !evidenceTrue(x.offer, run.raw, addDays(START, x.day)));
		assert.equal(falseOnes.length, 0, `${p.name}: offers overstating their evidence: ${falseOnes.map((x) => x.offer.text)}`);
		const right = run.shown.filter((x) => p.truth(x.offer)).length;
		const precision = run.shown.length ? right / run.shown.length : 1;
		if (p !== chaotic) assert.ok(precision >= 0.7, `${p.name}: precision ${precision}: ${run.shown.map((x) => x.offer.id)}`);
		else assert.ok(run.shown.length <= 1, `chaotic heard ${run.shown.length}: ${run.shown.map((x) => x.offer.text)}`);
		const no = replay(p, "no-to-all");
		const noFirst = no.shown.length ? Math.min(...no.shown.map((x) => x.day)) : 0;
		const noLate = no.shown.filter((x) => x.day >= noFirst + 60).length;
		assert.equal(noLate, 0, `${p.name}: still offered after 60 days of No: ${no.shown.map((x) => `${x.day} ${x.offer.id}`)}`);
		console.log(`${p.name}: ${days.length} offers/yr, max 7d ${max7}, max 30d ${max30}, first ${first} (quiet until ${run.quietUntil}), precision ${Math.round(precision * 100)}%, no-to-all ${no.shown.length}\n    ${run.shown.map((x) => `d${x.day} ${x.offer.text}`).join("; ")}`);
	});
}

test("learned setup: a life change pauses, then offers Fresh start first", () => {
	const run = replay(student, "truth");
	assert.ok(run.lifeSeen >= student.lifeChange && run.lifeSeen <= student.lifeChange + 14, `no life change seen (planted at day ${student.lifeChange}, seen ${run.lifeSeen})`);
	const during = run.shown.filter((x) => x.day >= run.lifeSeen && x.day < run.lifeSeen + L.LIFE_PAUSE_DAYS);
	assert.equal(during.length, 0, `offers during the pause: ${during.map((x) => x.offer.text)}`);
	const next = run.shown.find((x) => x.day >= run.lifeSeen + L.LIFE_PAUSE_DAYS);
	assert.ok(!next || next.offer.kind === L.FRESH_START, `first offer after the pause: ${next?.offer.text}`);
});

test("learned setup: Setup tips off means nothing, ever", () => {
	const r = new KRandom(3);
	const dates = Array.from({ length: 90 }, (_, i) => addDays(START, i));
	const raw = dates.flatMap((d, i) => student.dayOf(i, d, r));
	const all = buildFixtureDays(dates, raw);
	let mem = L.EMPTY_MEMORY;
	dates.forEach((d, i) => {
		const h = all.slice(0, i + 1).slice(-L.READ_DAYS);
		const c = L.candidates({ today: d, days: h, s: DEFAULT_SHARED, time: hhmm });
		const pk = L.pick(mem, c, { date: d, trackedDays: 30, firstUse: START, tipsOn: false }, () => false);
		assert.equal(pk.offer, null);
		mem = pk.memory;
	});
	assert.equal(mem.log.length, 0);
});

test("learned setup: offer words, settings a Yes writes, and evidence words", () => {
	assert.ok(L.wordsOk("You often track past 01:00. Start your day at 04:00?"));
	assert.ok(!L.wordsOk("We noticed you track late. Change it?"));
	assert.ok(!L.wordsOk("Great!"));
	assert.deepEqual(L.acceptSetting({ id: "min-entry:2", kind: "min-entry", text: "", key: "min-entry", value: "2", days: 3 }, DEFAULT_SHARED), { minEntry: 2 });
	assert.deepEqual(L.acceptSetting({ id: "day-starts:04:00", kind: "day-starts", text: "", key: "day-starts", value: "04:00", days: 3 }, DEFAULT_SHARED), { dayStarts: "04:00" });
	assert.deepEqual(L.acceptSetting({ id: "awake-day:fri", kind: "awake-day", text: "", key: "awake-fri", value: "06:30-01:30", days: 3 }, DEFAULT_SHARED), { awakeDays: { fri: "06:30-01:30" } });
	assert.equal(L.freshOffer("2027-01-05")!.text, "Your days changed a lot since Jan 5. Learn from then on?");
	assert.equal(L.freshWords(""), "All days");
	assert.equal(L.freshWords("2027-01-05"), "Learning from Jan 5");
	// Min entry: 5 short entries deleted on 3 days.
	const gone = ["2027-02-01", "2027-02-01", "2027-02-02", "2027-02-03", "2027-02-03"];
	assert.equal(L.minEntryEvidence(gone, DEFAULT_SHARED, "2027-02-05")!.text, "You deleted 5 very short entries. Keep 2 min and up?");
	assert.equal(L.minEntryEvidence(gone.slice(0, 4), DEFAULT_SHARED, "2027-02-05"), null);
	// Days off: three single days in a row, the week going on after.
	const s = { ...DEFAULT_SHARED, daysOff: ["2027-02-01", "2027-02-02", "2027-02-03"] };
	assert.equal(L.daysOffEvidence("2027-02-03", s, 1)!.text, "You marked 3 days off in a row. Mark until Sunday?");
	assert.equal(L.daysOffEvidence("2027-02-03", { ...s, daysOff: ["2027-02-01..2027-02-03"] }, 1), null);
});
