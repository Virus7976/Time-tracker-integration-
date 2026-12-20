// The Obsi family: the apps and plugins that share one vault, for "Part of the Obsi family" in Settings.
// This mirrors obsi-core/tools/ecosystem/members.json (apps and plugins). Change it there first, then here,
// in every plugin that carries this file. No Obsidian parts, so it can be tested on its own.

export interface ObsiMember {
	id: string;
	name: string;
	kind: "Android app" | "Obsidian plugin";
	/** One plain sentence: what it does. */
	what: string;
	/** Android apps: the latest APK on GitHub. Plugins: the plugin's page in Obsidian. */
	url: string;
}

const app = (id: string, name: string, repo: string, what: string): ObsiMember => ({
	id,
	name,
	kind: "Android app",
	what,
	url: `https://github.com/${repo}/releases/latest`,
});

const plugin = (id: string, name: string, what: string): ObsiMember => ({
	id,
	name,
	kind: "Obsidian plugin",
	what,
	url: `obsidian://show-plugin?id=${id}`,
});

export const OBSI_FAMILY: readonly ObsiMember[] = [
	app("obsitube", "ObsiTube", "Virus7976/obsidian-web-clipper-YouTube-android-Private", "Watch YouTube and films with the words on screen. Highlight what is said and keep it as a note."),
	app("obsiread", "ObsiRead", "Virus7976/obsiread", "Read web pages, books and PDFs in a clean reader. Highlight them and clip them to your vault."),
	app("obsilearn", "ObsiLearn", "Virus7976/Obsi-Learn", "Your video courses from a folder, a NAS, Drive or a feed. Highlight what the teacher says."),
	app("obsitime", "ObsiTime", "Virus7976/Obsitime", "Track your time with one tap, rate how it went, and find it in your daily notes."),
	plugin("hours", "Hours", "The ObsiTime timer inside Obsidian. Start, stop, and read your days back like a diary."),
	plugin("clips", "Clips", "Puts the highlights that fit the note you are writing beside it, and brings back ones you forgot."),
	plugin("reel", "Reel", "Tracks films and series. A film you watch in ObsiTube shows in its diary, with your quotes."),
	plugin("spaced-writing", "Spaced Writing", "Spaced repetition by writing. The words and quotes you save in the apps come in too."),
];

/** Every member but this plugin itself, apps first. */
export function otherMembers(selfId: string): ObsiMember[] {
	return OBSI_FAMILY.filter((m) => m.id !== selfId);
}

/** The line under a member's name: "Android app. Watch YouTube and films…". */
export function memberDesc(m: ObsiMember): string {
	return `${m.kind}. ${m.what}`;
}
