/**
 * The path part of every menu, in one order: start it, see it, then change it. Today's recent rows, an
 * entry's menu and Review's path rows all build from this list, so the same action sits in the same place.
 */

export type PathAction = "start" | "show" | "colour" | "goal" | "rename" | "archive" | "offClock" | "countsFor" | "rate" | "alongside" | "ask" | "aim" | "dailyTask" | "steps" | "funnel";

export interface PathMenuItem {
	id: PathAction;
	title: string;
	icon: string;
	/** A switch item: shows a tick when on. */
	checked?: boolean;
}

export interface PathMenuContext {
	/** Start is left out where it would make no sense (the entry's own menu already says Edit). */
	start: boolean;
	/** Already in Review: "Show in diary"; elsewhere: "Show in Review". */
	inReview: boolean;
	hasGoal: boolean;
	archived: boolean;
	/** Off the clock now (Sleep): given, the menu ends with the switch for it. */
	offClock?: boolean;
	/** Given: the setup items (Counts for, Rate, Alongside, Always ask) follow, with these states. */
	setup?: { countsFor: string[]; rate: number | null; alongside: boolean; ask: boolean };
	/** Given: the pyramid items (Set aim, Add daily task, Add aim step, Steps), with the path's aim now ("" for none). */
	aim?: string;
	/** The path's funnel steps now (the Counts column), for the Steps item's title. */
	funnel?: string[];
}

export function pathMenuItems(c: PathMenuContext): PathMenuItem[] {
	const out: PathMenuItem[] = [];
	if (c.start) out.push({ id: "start", title: "Start", icon: "play" });
	out.push(
		{ id: "show", title: c.inReview ? "Show in diary" : "Show in Review", icon: "notebook-text" },
		{ id: "colour", title: "Colour…", icon: "palette" },
		{ id: "goal", title: c.hasGoal ? "Change goal…" : "Set goal…", icon: "target" },
		...(c.aim !== undefined
			? [
					{ id: "aim" as const, title: c.aim ? `Aim: ${c.aim}…` : "Set aim…", icon: "mountain" },
					{ id: "dailyTask" as const, title: "Add daily task…", icon: "list-checks" },
					...(c.aim ? [{ id: "steps" as const, title: "Add aim step…", icon: "milestone" }] : []),
					{ id: "funnel" as const, title: c.funnel?.length ? `Steps: ${c.funnel.join(" › ")}…` : "Steps…", icon: "list-ordered" },
				]
			: []),
		{ id: "rename", title: "Rename path everywhere…", icon: "pencil-line" },
		{ id: "archive", title: c.archived ? "Show in the picker again" : "Archive", icon: c.archived ? "archive-restore" : "archive" },
	);
	if (c.offClock !== undefined) out.push({ id: "offClock", title: "Off the clock", icon: "bed", checked: c.offClock });
	if (c.setup) {
		const s = c.setup;
		out.push(
			{ id: "countsFor", title: s.countsFor.length ? `Counts for ${s.countsFor.join(", ")}…` : "Counts for…", icon: "git-merge" },
			{ id: "rate", title: s.rate !== null ? `Rate: ${s.rate} an hour…` : "Rate…", icon: "coins" },
			{ id: "alongside", title: "Runs alongside others", icon: "layers", checked: s.alongside },
			{ id: "ask", title: "Ask for details at stop", icon: "message-square", checked: s.ask },
		);
	}
	return out;
}
