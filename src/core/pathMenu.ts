/**
 * The path part of every menu, in one order: start it, see it, then change it. Today's recent rows, an
 * entry's menu and Review's path rows all build from this list, so the same action sits in the same place.
 */

export type PathAction = "start" | "show" | "colour" | "goal" | "rename" | "archive";

export interface PathMenuItem {
	id: PathAction;
	title: string;
	icon: string;
}

export interface PathMenuContext {
	/** Start is left out where it would make no sense (the entry's own menu already says Edit). */
	start: boolean;
	/** Already in Review: "Show in diary"; elsewhere: "Show in Review". */
	inReview: boolean;
	hasGoal: boolean;
	archived: boolean;
}

export function pathMenuItems(c: PathMenuContext): PathMenuItem[] {
	const out: PathMenuItem[] = [];
	if (c.start) out.push({ id: "start", title: "Start", icon: "play" });
	out.push(
		{ id: "show", title: c.inReview ? "Show in diary" : "Show in Review", icon: "notebook-text" },
		{ id: "colour", title: "Colour…", icon: "palette" },
		{ id: "goal", title: c.hasGoal ? "Change goal…" : "Set goal…", icon: "target" },
		{ id: "rename", title: "Rename path everywhere…", icon: "pencil-line" },
		{ id: "archive", title: c.archived ? "Show in the picker again" : "Archive", icon: c.archived ? "archive-restore" : "archive" },
	);
	return out;
}
