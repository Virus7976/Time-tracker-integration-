/**
 * Git conflicts inside our own lines. When two devices change the same note and git (Obsidian Git on the
 * desktop, GitSync on the phone) cannot merge them, it leaves markers in the file:
 *
 *   <<<<<<< HEAD
 *   - 15:48 – 16:13 **school** ★1 ^thitait
 *   =======
 *   - 15:48 – 16:11 **school** ★1 ^thitait
 *   - 16:12 – 16:13 **Friends** ^tdapqiq
 *   >>>>>>> origin/main
 *
 * A conflict whose every line is ours (entries, day headings, region markers, blank lines) is merged here with
 * no question: every entry from every side is kept, once. For an entry on both sides that differs, the line
 * that changed wins (see settle and Before); the fuller line only when that cannot be told. A conflict with
 * any other text in it is the person's to settle and is never touched.
 * Repeated bad merges leave nested and unclosed markers; those are read as one conflict from the first marker
 * to the last. (TimeConflict.kt)
 */
import { closeMarker, findRegions, isDayHeading, isRegionMarker, parseDoc, putEntry, type DocEntry, type Region } from "./doc";
import { parseLine } from "./line";
import { addTag, tagsOf } from "./tags";
import { Lines } from "./text";

const MARK = /^(<{7}|\|{7}|={7}|>{7})(?:\s.*)?$/;
const QUICK = /^(<{7}|\|{7}|>{7})/m;
const EMPTY_BULLET = /^\s*[-*+]\s*$/;
const BLOCK_ID = /\^([A-Za-z0-9-]+)[ \t]*$/gm;
/** An entry line ("- 09:00 – 10:00 **School** ^tabc"), as sync.ts and TimeConflict.kt test it. */
const TIME_LINE = /^\s*[-*+]\s+\d{1,2}:\d{2}\s*[\u2013\u2014-]/;

/**
 * The entry lines of a note, each trimmed, one per line, in file order. What a note's entries looked like at
 * one moment, small enough to keep per file (see Before). The same on the phone (TimeConflict.timeLines).
 */
export function timeLines(text: string): string {
	const out: string[] = [];
	for (const t of text.split(/\r?\n/)) if (TIME_LINE.test(t)) out.push(t.trim());
	return out.join("\n");
}

/**
 * What this device knew of a file before git merged into it, as timeLines:
 *   base: the entry lines when this device last took in a change from the other side (a pull), so the last
 *         lines both devices are known to have had. git's merge base, as near as an app can know it.
 *   mine: the entry lines as this device last saw or wrote them, just before the merge.
 *
 * Why base and not mine: git's union merge (see GIT_ATTRIBUTES) keeps BOTH sides of any hunk both devices
 * touched, so an entry one side changed and the other left alone, next to a line the other side changed, ends
 * up twice. The copy that equals the base is the one nobody changed: it is stale, whichever side it came from.
 * mine alone cannot tell that (our copy is in mine whether we changed it or not).
 *
 *   base  - 09:00 – 10:00 **A** ^ta          (both had this)
 *   desk  - 09:00 – 09:40 **A** ^ta          (end shortened here)
 *   phone - 09:00 – 10:00 **A** ^ta  + a new line after it
 *   union - 09:00 – 09:40 ^ta, 09:00 – 10:00 ^ta, the new line
 *   kept  - 09:00 – 09:40 ^ta: the 10:00 copy is the base line. (The fuller rule kept 10:00: the edit undone.)
 *
 * The same goes for a start moved earlier, a tag or rating taken off, a path changed: the copy equal to the
 * base goes. Both copies changed (neither is the base): the fuller line, as before. No base known: fuller.
 *
 * A delete: base has L, this device deleted it (L not in mine), the other side changed a line next to it, so
 * the union put L back, unchanged. L is in base, not in mine, and in the merge as it was: it goes again. Had
 * the other side changed L itself, the changed L is not in base and stays (a change beats a delete). Known
 * gap: when the OTHER device deleted L and this one merges, nothing here can tell (L is in base and in mine);
 * that device puts it right when it merges next, by the same rule.
 */
export interface Before {
	base: string;
	mine: string;
}

const lineSet = (t: string) => new Set(t ? t.split("\n") : []);

/** Entry lines that are in base, not in mine, and in the text: deleted here, put back by a union merge. */
function staleLines(text: string, before: Before | undefined): Set<string> {
	const out = new Set<string>();
	if (!before || before.base === before.mine) return out;
	const base = lineSet(before.base), mine = lineSet(before.mine);
	for (const t of timeLines(text).split("\n")) if (t && base.has(t) && !mine.has(t)) out.add(t);
	return out;
}

/** True for a git conflict marker line: "<<<<<<< HEAD", "|||||||", "=======", ">>>>>>> origin/main". */
export function isConflictMarker(t: string): boolean {
	return MARK.test(t);
}

/**
 * True when the text may hold a git conflict (a cheap test before the full read): conflict markers, or one
 * entry id twice, which is what git's union merge leaves (see GIT_ATTRIBUTES).
 */
export function mayHaveConflict(text: string, before?: Before): boolean {
	return QUICK.test(text) || mayHaveTwins(text) || staleLines(text, before).size > 0;
}

/** True when some block id ("^th5fmwb") is on two lines. */
export function mayHaveTwins(text: string): boolean {
	const seen = new Set<string>();
	for (const m of text.matchAll(BLOCK_ID)) {
		if (seen.has(m[1])) return true;
		seen.add(m[1]);
	}
	return false;
}

/**
 * The .gitattributes ObsiTime and Hours put in their folder. When the phone and the computer change the same
 * time file before they sync, git keeps the lines of both sides instead of stopping with a merge question; the
 * apps then keep each entry once (the changed line, see settle). Only the time files, anchored to the folder:
 * Waiting, the imports ("Imported from X.md"; "?" stands for the spaces, which a pattern cannot hold), and the
 * month and year files under their default names (YYYY-MM, YYYY). Any other note in the folder, at any depth,
 * and the settings file keep git's usual merge. Byte for byte the same as TimeConflict.GIT_ATTRIBUTES.
 */
export const GIT_ATTRIBUTES =
	"# Made by ObsiTime and Hours. When two devices change the same time file before they sync,\n" +
	"# git keeps the lines of both, and the apps keep each entry once. So git never stops to ask.\n" +
	"# Only the time files: other notes here merge as usual.\n" +
	"/Waiting.md merge=union\n" +
	"/Imported?from?*.md merge=union\n" +
	"/[0-9][0-9][0-9][0-9]-[0-9][0-9].md merge=union\n" +
	"/[0-9][0-9][0-9][0-9].md merge=union\n";

/** What older versions wrote: "*.md" took in every note under the folder. Replaced only when unchanged. */
export const OLD_GIT_ATTRIBUTES =
	"# Made by ObsiTime and Hours. When two devices change the same time file before they sync,\n" +
	"# git keeps the lines of both, and the apps keep each entry once. So git never stops to ask.\n" +
	"*.md merge=union\n" +
	"ObsiTime.md !merge\n";

/**
 * The .gitattributes to write over `had`, or null to leave it: the old generated text, unchanged by the person
 * (line endings aside), becomes the new one in the same line endings. Anything else is theirs.
 */
export function attributesUpdate(had: string): string | null {
	if (had.replace(/\r\n/g, "\n") !== OLD_GIT_ATTRIBUTES) return null;
	return had.includes("\r\n") ? GIT_ATTRIBUTES.replace(/\n/g, "\r\n") : GIT_ATTRIBUTES;
}

export interface Zone {
	/** First and last marker line of the conflict. */
	from: number;
	to: number;
	/** Every line in it is one of ours, and it is in or about our regions: we may merge it. */
	ours: boolean;
}

/** A line a conflict of ours may hold besides its markers. */
function understood(t: string): boolean {
	return !t.trim() || EMPTY_BULLET.test(t) || parseLine(t) !== null || isDayHeading(t) || isRegionMarker(t);
}

const lastOf = (r: Region) => (r.close >= 0 ? r.close : r.end);

/**
 * The git conflicts in a note. One starts at "<<<<<<<" and ends at the ">>>>>>>" that closes it, counting
 * nested ones; one never closed runs to the last marker in the note. A lone "|||||||" or ">>>>>>>" is a
 * conflict of its own. A lone "=======" is not (it underlines a heading in markdown).
 */
export function conflictZones(l: Lines): Zone[] {
	const raw: { from: number; to: number }[] = [];
	let cur: { from: number; to: number } | null = null;
	let depth = 0;
	for (let i = 0; i < l.length; i++) {
		const m = MARK.exec(l.lines[i]);
		if (!m) continue;
		const k = m[1][0];
		if (k === "<") {
			cur ??= { from: i, to: i };
			cur.to = i;
			depth++;
		} else if (k === ">") {
			if (!cur) {
				raw.push({ from: i, to: i });
				continue;
			}
			cur.to = i;
			if (--depth <= 0) {
				raw.push(cur);
				cur = null;
				depth = 0;
			}
		} else if (cur) cur.to = i;
		else if (k === "|") raw.push({ from: i, to: i });
	}
	if (cur) raw.push(cur);
	if (!raw.length) return [];
	const regions = findRegions(l);
	return raw.map((z) => {
		let all = true, touches = false;
		for (let i = z.from; i <= z.to && all; i++) {
			const t = l.lines[i];
			if (MARK.test(t)) continue;
			if (!understood(t)) all = false;
			else if (t.trim() && !EMPTY_BULLET.test(t)) touches = true;
		}
		// Only markers (and blank lines): ours when it sits inside one of our regions.
		if (all && !touches) touches = regions.some((r) => r.open < z.from && z.to <= r.end);
		return { ...z, ours: all && touches };
	});
}

/**
 * Of two lines for one entry, the fuller: one with an end over a running one; else the later end; else the one
 * with more of rating and note. The other's rating or note fills a gap in it, and its tags join it.
 */
export function fuller(a: DocEntry, b: DocEntry): DocEntry {
	const rank = (e: DocEntry) => [e.end !== null ? 1 : 0, e.end ?? -1, (e.rating !== null ? 1 : 0) + (e.note ? 1 : 0)];
	const ra = rank(a), rb = rank(b);
	let win = a, lose = b;
	for (let k = 0; k < ra.length; k++)
		if (ra[k] !== rb[k]) {
			if (rb[k] > ra[k]) {
				win = b;
				lose = a;
			}
			break;
		}
	const out = { ...win };
	if (out.rating === null) out.rating = lose.rating;
	if (!out.note) out.note = lose.note;
	else for (const t of tagsOf(lose.note)) out.note = addTag(out.note, t);
	return out;
}

/**
 * Of two lines for one entry, the one to keep. The copy that equals a line of `base` is the stale one (nobody
 * changed it since both devices had it), so the other wins whole: its shorter end, later start, missing tag or
 * rating stay as they are. When both or neither are in base, the fuller line (see fuller). See Before.
 */
export function settle(a: DocEntry, b: DocEntry, rawA: string, rawB: string, base?: ReadonlySet<string>): DocEntry {
	if (base) {
		const oa = base.has(rawA.trim()), ob = base.has(rawB.trim());
		if (oa !== ob) return oa ? b : a;
	}
	return fuller(a, b);
}

export interface Resolved {
	/** The note with those conflicts merged. */
	text: string;
	/** How many entries the merged conflicts held (each once). */
	entries: number;
	/** The merged conflicts, as line ranges of the old text. */
	zones: [number, number][];
}

interface Plan {
	failed: Zone[];
	result?: Resolved;
}

/**
 * Merges the git conflicts of ours in a note. `date` is the day of a daily note, "" for a file with day
 * headings. `before`: what this device knew of the file before the merge, so the changed copy of an entry wins
 * and a delete stays a delete (see Before). Null when there is none to merge (conflicts with the person's text
 * in them stay as they are).
 */
export function resolveConflicts(text: string, date: string, before?: Before): Resolved | null {
	if (!mayHaveConflict(text, before)) return null;
	const l = new Lines(text);
	let ok = conflictZones(l).filter((z) => z.ours);
	while (ok.length) {
		const plan = tryPlan(l, ok, date, before);
		if (plan.result) return plan.result;
		ok = ok.filter((z) => !plan.failed.includes(z));
	}
	return resolveTwins(l, date, before);
}

/**
 * One entry on two lines in a device's region, with no markers: git's union merge kept both sides. Or a line
 * deleted here that the union put back (see Before). Each such region is read as a conflict of its own and
 * merged the same way. Resolved.entries counts the twins and the lines taken out again.
 */
function resolveTwins(l: Lines, date: string, before?: Before): Resolved | null {
	const text = l.toString();
	const stale = staleLines(text, before);
	if (!mayHaveTwins(text) && !stale.size) return null;
	const p = parseDoc(l, date);
	const count = new Map<string, number>();
	const devices = new Set<string>();
	let gone = 0;
	for (const e of p.entries) {
		const k = `${e.device}|${e.date}|${e.id}`;
		count.set(k, (count.get(k) ?? 0) + 1);
		if (stale.has(l.lines[e.line].trim())) {
			devices.add(e.device);
			gone++;
		}
	}
	const twins = [...count].filter(([, n]) => n > 1).map(([k]) => k);
	if (!twins.length && !gone) return null;
	for (const k of twins) devices.add(k.slice(0, k.indexOf("|")));
	const zones: Zone[] = p.regions.filter((r) => devices.has(r.device)).map((r) => ({ from: r.open, to: lastOf(r), ours: true }));
	const plan = tryPlan(l, zones, date, before);
	return plan.result ? { ...plan.result, entries: twins.length + gone } : null;
}

function tryPlan(l: Lines, zones: Zone[], date: string, before?: Before): Plan {
	// The note without the markers of these conflicts: every side's lines one after another.
	const zoneOf = new Array<number>(l.length).fill(-1);
	zones.forEach((z, k) => {
		for (let i = z.from; i <= z.to; i++) zoneOf[i] = k;
	});
	const s = new Lines("");
	s.eol = l.eol;
	const origin: number[] = [];
	for (let i = 0; i < l.length; i++) {
		if (zoneOf[i] >= 0 && MARK.test(l.lines[i])) continue;
		s.lines.push(l.lines[i]);
		s.ends.push(l.ends[i]);
		origin.push(i);
	}
	if (s.length && l.ends[l.length - 1] === "") s.ends[s.length - 1] = "";
	const p = parseDoc(s, date);
	// A line's day as its own side has it: the day heading above it in its side, else the one above the
	// conflict. (The sides one after another would put a line under the other side's heading.)
	const sideDay = (i: number): string | null => {
		while (--i >= 0) {
			const t = l.lines[i];
			if (zoneOf[i] >= 0 && MARK.test(t)) i = zones[zoneOf[i]].from;
			else if (isDayHeading(t)) return t.replace(/^#+\s+/, "").trim();
			else if (isRegionMarker(t)) return null;
		}
		return null;
	};
	const byLine = new Map<number, DocEntry>();
	for (const e of p.entries) {
		if (zoneOf[origin[e.line]] >= 0) e.date = sideDay(origin[e.line]) ?? e.date;
		byLine.set(e.line, e);
	}
	const regionOf = (j: number) => p.regions.find((r) => r.open <= j && j <= lastOf(r));

	const failed = new Set<Zone>();
	const devices = new Set<string>();
	const zoneDevices = zones.map(() => new Set<string>());
	const zoneKeys = new Set<string>();
	zones.forEach((z, k) => {
		// The zone's lines in the stripped note: a..b (b < a when only markers were in it).
		let a = origin.findIndex((o) => o >= z.from);
		if (a < 0) a = s.length;
		let b = a - 1;
		while (b + 1 < s.length && origin[b + 1] <= z.to) b++;
		for (const r of p.regions) if (r.open <= Math.max(b, a - 1) && lastOf(r) >= a) zoneDevices[k].add(r.device);
		for (let j = a; j <= b; j++) {
			const t = s.lines[j];
			if (!t.trim() || EMPTY_BULLET.test(t)) continue;
			if (!regionOf(j)) failed.add(z);
			if (parseLine(t) !== null) {
				const e = byLine.get(j);
				// Not read as an entry (outside a region), or a day heading that puts it on another day.
				if (!e || (date && e.date !== date)) failed.add(z);
				else zoneKeys.add(`${e.device}|${e.date}|${e.id}`);
			}
		}
		if (!zoneDevices[k].size) failed.add(z);
	});
	zones.forEach((z, k) => {
		if (!failed.has(z)) for (const d of zoneDevices[k]) devices.add(d);
	});
	// A region with a line we cannot read is rebuilt by no one: the person's line would move.
	zones.forEach((z, k) => {
		for (const d of zoneDevices[k]) if (p.bad.some((x) => x.device === d)) failed.add(z);
	});
	if (failed.size) return { failed: [...failed] };

	// Each device's entries, every side, once: the changed copy (see settle). A line deleted here that the
	// merge put back, unchanged and alone, goes again (see Before).
	const base = before ? lineSet(before.base) : undefined;
	const stale = staleLines(s.toString(), before);
	const winners = new Map<string, DocEntry[]>();
	for (const d of devices) {
		const keyed = new Map<string, { e: DocEntry; raw: string; n: number }>();
		for (const e of p.entries) {
			if (e.device !== d) continue;
			const k = `${e.date}|${e.id}`;
			const raw = s.lines[e.line].trim();
			const had = keyed.get(k);
			if (!had) keyed.set(k, { e, raw, n: 1 });
			else {
				const w = settle(had.e, e, had.raw, raw, base);
				keyed.set(k, { e: w, raw: w === had.e ? had.raw : w === e ? raw : "", n: had.n + 1 });
			}
		}
		const kept = [...keyed.values()].filter((x) => !(x.n === 1 && stale.has(x.raw))).map((x) => x.e);
		winners.set(d, kept.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.start - y.start)));
	}

	// Each of those regions emptied (the first kept, any others gone), and the conflicts' blank lines too.
	const drop = new Array<boolean>(s.length).fill(false);
	const closeAfter = new Map<number, string>();
	const hidden = new Map<string, boolean>();
	for (const d of devices) {
		const spans = p.regions.filter((r) => r.device === d).sort((x, y) => x.open - y.open);
		spans.forEach((r, i) => {
			for (let j = r.open; j <= lastOf(r); j++) drop[j] = true;
			if (i === 0) {
				drop[r.open] = false;
				closeAfter.set(r.open, closeMarker(d, r.hidden));
				hidden.set(d, r.hidden);
			}
		});
	}
	for (let j = 0; j < s.length; j++) if (zoneOf[origin[j]] >= 0 && !regionOf(j)) drop[j] = true;
	const out = new Lines("");
	out.eol = l.eol;
	for (let j = 0; j < s.length; j++) {
		if (drop[j]) continue;
		out.lines.push(s.lines[j]);
		out.ends.push(s.ends[j] || l.eol);
		const c = closeAfter.get(j);
		if (c !== undefined) {
			out.lines.push(c);
			out.ends.push(l.eol);
		}
	}
	if (out.length && l.ends[l.length - 1] === "") out.ends[out.length - 1] = "";
	for (const d of devices)
		for (const e of winners.get(d)!) putEntry(out, d, e.date, e, { heading: "", dayHeadings: !date, hidden: hidden.get(d)! });
	return { failed: [], result: { text: out.toString(), entries: zoneKeys.size, zones: zones.map((z) => [z.from, z.to]) } };
}
