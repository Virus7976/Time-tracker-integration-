/**
 * The rules of "How was it?", the same for the box in Today and the floating one: when to ask, when a face
 * ends it, and when the time-out waits.
 */

/** Under this, a run was a mis-tap or a quick change of mind: no question. */
export const MIN_ASK_MS = 60000;

/**
 * Ask about an entry that ran `min` minutes, when the settings ask after `after` minutes (Infinity = never).
 * `ranMs` is the exact run time when this device started it, else null.
 */
export function worthAsking(min: number, after: number, ranMs: number | null): boolean {
	if (!Number.isFinite(after)) return false;
	if (ranMs !== null && ranMs < MIN_ASK_MS) return false;
	return min >= Math.max(1, after);
}

/** A face saves and ends the question, unless a note or a tag is being typed: then Enter or Done ends it. */
export function faceFinishes(noteText: string, tagBoxOpen: boolean): boolean {
	return !noteText.trim() && !tagBoxOpen;
}

/** When the time runs out: wait while the pointer is on it, the tag box is open, or a note is being typed. */
export function askWaits(s: { hovered: boolean; picking: boolean; typing: boolean }): boolean {
	return s.hovered || s.picking || s.typing;
}

/**
 * Paths Hours wrote itself, with when. A change to one of them within `ms` is our own echo; any other change
 * came from outside (the Windows switcher, a sync).
 */
export class RecentWrites {
	private at = new Map<string, number>();

	constructor(private ms = 3000) {}

	mark(path: string, now: number): void {
		this.at.set(path, now);
		// Keep it small: forget what is long past.
		if (this.at.size > 50) for (const [p, t] of this.at) if (now - t > this.ms) this.at.delete(p);
	}

	/** True when Hours wrote this path in the last `ms`. */
	ours(path: string, now: number): boolean {
		const t = this.at.get(path);
		return t !== undefined && now - t >= 0 && now - t <= this.ms;
	}
}
