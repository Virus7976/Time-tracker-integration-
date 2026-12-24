/** The key line under a picker, worded like Obsidian's quick switcher: "↑↓ to navigate", "↵ to open", "esc to dismiss". */
export interface KeyHint {
	command: string;
	purpose: string;
}

/** "open" and "to open" both become "to open"; the rest of the words keep their case. */
export function toPurpose(words: string): string {
	const w = words.trim().replace(/^to\s+/i, "");
	return `to ${w.charAt(0).toLowerCase()}${w.slice(1)}`;
}

/**
 * The footer for a picker: navigate, Enter with its verb, any extra keys, dismiss. Every purpose starts
 * with "to ", lowercase, so all of Hours' pickers read the same.
 */
export function pickerKeys(enter: string, extra: KeyHint[] = []): KeyHint[] {
	return [
		{ command: "↑↓", purpose: "to navigate" },
		{ command: "↵", purpose: toPurpose(enter) },
		...extra.map((k) => ({ command: k.command, purpose: toPurpose(k.purpose) })),
		{ command: "esc", purpose: "to dismiss" },
	];
}
