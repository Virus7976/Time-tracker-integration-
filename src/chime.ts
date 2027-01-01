/**
 * One soft two-note chime, made with Web Audio (Obsidian has no sound API and Hours ships no audio files).
 * Sine tones with a slow attack and a long fade, like a calendar alert, never a beep. Never throws.
 */
export function playChime(volume: number): void {
	const v = Math.max(0, Math.min(100, volume)) / 100;
	if (v <= 0) return;
	try {
		const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
		if (!Ctx) return;
		const ctx = new Ctx();
		const t0 = ctx.currentTime + 0.02;
		// A rising major sixth (E5 to C#6), each note fading out over most of a second.
		[
			[659.25, 0],
			[1108.73, 0.22],
		].forEach(([f, at]) => {
			const osc = ctx.createOscillator();
			const gain = ctx.createGain();
			osc.type = "sine";
			osc.frequency.value = f;
			const s = t0 + at;
			gain.gain.setValueAtTime(0.0001, s);
			gain.gain.exponentialRampToValueAtTime(0.25 * v, s + 0.03);
			gain.gain.exponentialRampToValueAtTime(0.0001, s + 0.9);
			osc.connect(gain).connect(ctx.destination);
			osc.start(s);
			osc.stop(s + 0.95);
		});
		window.setTimeout(() => void ctx.close().catch(() => undefined), 1600);
	} catch {
		// No audio device, or audio blocked: the notice alone is enough.
	}
}
