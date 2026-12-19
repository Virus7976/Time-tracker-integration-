/**
 * A note as lines, each with its own line ending, so a file is written back byte for byte except the lines
 * we change. New lines get the note's usual ending (CRLF when most lines have it).
 */
export class Lines {
	lines: string[] = [];
	/** ends[i] follows lines[i]: "\n", "\r\n", or "" for a last line with no break. */
	ends: string[] = [];
	eol: "\n" | "\r\n";

	constructor(text: string) {
		const re = /\r?\n/g;
		let last = 0;
		let m: RegExpExecArray | null;
		let crlf = 0, lf = 0;
		while ((m = re.exec(text))) {
			this.lines.push(text.slice(last, m.index));
			this.ends.push(m[0]);
			if (m[0] === "\r\n") crlf++;
			else lf++;
			last = m.index + m[0].length;
		}
		if (last < text.length) {
			this.lines.push(text.slice(last));
			this.ends.push("");
		}
		this.eol = crlf > lf ? "\r\n" : "\n";
	}

	get length(): number {
		return this.lines.length;
	}

	/** Puts new lines in at index i. */
	insert(i: number, ...add: string[]): void {
		if (!add.length) return;
		const ends = add.map(() => this.eol as string);
		// After a last line with no break: it gets one, and the new last line keeps "no break".
		if (i === this.lines.length && i > 0 && this.ends[i - 1] === "") {
			this.ends[i - 1] = this.eol;
			ends[ends.length - 1] = "";
		}
		this.lines.splice(i, 0, ...add);
		this.ends.splice(i, 0, ...ends);
	}

	remove(i: number, count = 1): void {
		if (count <= 0) return;
		const toEnd = i + count >= this.lines.length;
		const finalEnd = this.ends[this.ends.length - 1];
		this.lines.splice(i, count);
		this.ends.splice(i, count);
		if (toEnd && this.lines.length && finalEnd === "") this.ends[this.lines.length - 1] = "";
	}

	toString(): string {
		let s = "";
		for (let i = 0; i < this.lines.length; i++) s += this.lines[i] + this.ends[i];
		return s;
	}
}
