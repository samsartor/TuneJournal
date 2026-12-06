import { describe, expect, it } from 'vitest';
import {
	ATTACK_SECONDS,
	HUMANIZE_OFF,
	LILT_NOTCHES,
	MIN_STEP_GAP,
	SECONDARY,
	accentGain,
	emphasisWeights,
	NEUTRAL_STEP,
	beatGroups,
	composeSteps,
	humanizeKey,
	isRemapped,
	liltStarts,
	normalizeSteps,
	offsetRange,
	remapSteps,
	stepWarp,
	stepsFrom,
	withStep,
	type FeelSteps,
	type Step,
	humanizeNotes,
	isHumanizeOff,
	clampLilt,
	formatLilt,
	liltNotch,
	liltWarp,
	meterGrid,
	normalizeHumanize,
	shapeAttack,
	stressAt,
	type Grid,
	type Humanize,
	type NoteEvent
} from './humanize';

const E = 1 / 8;
const grid = (num: number, den: number) => meterGrid({ num, den }) as Grid;
/** Evenly spaced bar lines: `bars` bars of `length`, after a pickup of `pickup`. */
const bars = (bars: number, length: number, pickup = 0) => {
	const starts = pickup ? [0] : [];
	for (let i = 0; i < bars; i++) starts.push(pickup + i * length);
	return { starts, total: pickup + bars * length };
};
/** Stress of each quaver from `from` for `count` quavers, as a string: s(trong), w(eak), o(ff). */
const pattern = (
	g: Grid,
	starts: number[],
	total: number,
	from: number,
	count: number,
	copies = 1
) => {
	const groups = beatGroups(starts, total, g, copies);
	return Array.from({ length: count }, (_, i) => stressAt(groups, g, from + i * E)[0]).join('');
};

describe('beat grid', () => {
	it('groups quavers in twos in simple meters and threes in compound ones', () => {
		for (const [num, den] of [
			[4, 4],
			[2, 2],
			[2, 4],
			[3, 4],
			[3, 2]
		])
			expect(meterGrid({ num, den })).toEqual({
				unit: E,
				group: 2,
				measure: num / den,
				beat: 8 / den
			});
		for (const num of [6, 9, 12, 3])
			expect(meterGrid({ num, den: 8 })).toEqual({ unit: E, group: 3, measure: num / 8, beat: 3 });
	});

	it('leaves meters it doesn’t know alone', () => {
		expect(meterGrid({ num: 7, den: 8 })).toBeUndefined();
		expect(meterGrid({ num: 5, den: 8 })).toBeUndefined();
		expect(meterGrid({ num: 4, den: 16 })).toBeUndefined();
		expect(meterGrid({ num: 0, den: 4 })).toBeUndefined();
		expect(meterGrid(undefined)).toBeUndefined();
		expect(meterGrid({ num: 4 })).toBeUndefined();
	});

	it('stresses quavers 1, 3, 5, 7 of a reel bar (4/4 and 2/2) and 1, 3 in 2/4', () => {
		const { starts, total } = bars(2, 1);
		expect(pattern(grid(4, 4), starts, total, 0, 16)).toBe('swswswswswswswsw');
		expect(pattern(grid(2, 2), starts, total, 0, 8)).toBe('swswswsw');
		const polka = bars(2, 0.5);
		expect(pattern(grid(2, 4), polka.starts, polka.total, 0, 8)).toBe('swswswsw');
	});

	it('stresses quavers 1, 4, 7, 10 in 6/8, 9/8 and 12/8', () => {
		const jig = bars(2, 6 / 8);
		expect(pattern(grid(6, 8), jig.starts, jig.total, 0, 12)).toBe('swwswwswwsww');
		const slip = bars(1, 9 / 8);
		expect(pattern(grid(9, 8), slip.starts, slip.total, 0, 9)).toBe('swwswwsww');
		const slide = bars(1, 12 / 8);
		expect(pattern(grid(12, 8), slide.starts, slide.total, 0, 12)).toBe('swwswwswwsww');
	});

	it('counts a pickup back from the bar line', () => {
		// One quaver pickup in a reel: the 8th quaver of a bar, weak. Then the bar starts strong.
		const reel = bars(2, 1, E);
		expect(pattern(grid(4, 4), reel.starts, reel.total, 0, 5)).toBe('wswsw');
		// Two quavers in a jig ("AB|"): quavers 5 and 6 of a bar.
		const jig = bars(2, 6 / 8, 2 * E);
		expect(pattern(grid(6, 8), jig.starts, jig.total, 0, 5)).toBe('wwsww');
		// A crotchet pickup in a reel ("D2|"): quaver 7, strong.
		const crotchet = bars(2, 1, 2 * E);
		expect(pattern(grid(4, 4), crotchet.starts, crotchet.total, 0, 4)).toBe('swsw');
	});

	it('finds the pickup again at each time through, and inside a repeat', () => {
		// Jig, one-quaver pickup, a full last bar: twice through, each starting "A|".
		const once = [0, E, E + 6 / 8];
		const total1 = E + 12 / 8;
		const starts = [...once, total1, ...once.slice(1).map((t) => t + total1)];
		const total = 2 * total1;
		expect(pattern(grid(6, 8), starts, total, total1, 4, 2)).toBe('wsww');
		// Without knowing the times through, the second pickup counts as a short bar: from its start.
		expect(pattern(grid(6, 8), starts, total, total1, 4, 1)).toBe('ssww');
		// A shortened last bar of a part (5 quavers), then its pickup repeated (1): one bar between them.
		const split = [0, E, E + 6 / 8, E + 6 / 8 + 5 * E, E + 12 / 8];
		const splitTotal = E + 12 / 8 + 6 / 8;
		expect(pattern(grid(6, 8), split, splitTotal, E + 6 / 8, 7)).toBe('swwswws');
	});

	it('counts other short and long bars from their start', () => {
		// A 2/4 bar in a reel, then 4/4 again.
		const starts = [0, 0.5, 1.5];
		expect(pattern(grid(4, 4), starts, 2.5, 0, 12)).toBe('swswswswswsw');
		// A 7-quaver bar in a jig: its last quaver starts a group of its own.
		expect(pattern(grid(6, 8), [0, 7 * E], 13 * E, 0, 8)).toBe('swwswwss');
	});
});

describe('lilt', () => {
	const g = grid(4, 4);
	const { starts, total } = bars(4, 1);
	const groups = beatGroups(starts, total, g);

	it('keeps group boundaries and bar lines where they are', () => {
		const warp = liltWarp(groups, g, 1.5);
		for (let t = 0; t <= total; t += 2 * E) expect(warp(t)).toBeCloseTo(t, 9);
		const jig = grid(6, 8);
		const jigBars = bars(2, 6 / 8, E);
		const jigWarp = liltWarp(beatGroups(jigBars.starts, jigBars.total, jig), jig, 0.6);
		for (let t = E; t <= jigBars.total; t += 3 * E) expect(jigWarp(t)).toBeCloseTo(t, 9);
	});

	it('makes the strong quaver `ratio` times each of the others, monotonically', () => {
		const warp = liltWarp(groups, g, 2);
		// 2:1 pairs in a reel.
		expect(warp(E)).toBeCloseTo((4 / 3) * E, 9);
		expect(warp(2 * E) - warp(E)).toBeCloseTo((2 / 3) * E, 9);
		// 1.5:1: the first quaver 1.2 quavers long, the second 0.8.
		expect(liltWarp(groups, g, 1.5)(E)).toBeCloseTo(1.2 * E, 9);
		for (const ratio of [0.5, 0.8, 1.1, 1.5, 2]) {
			let last = -1;
			const w = liltWarp(groups, g, ratio);
			for (let t = 0; t <= total; t += 1 / 96) {
				expect(w(t)).toBeGreaterThanOrEqual(last);
				last = w(t);
			}
		}
	});

	it('in a jig, sets the first quaver against each of the other two', () => {
		const jig = grid(6, 8);
		const b = bars(2, 6 / 8);
		const warp = liltWarp(beatGroups(b.starts, b.total, jig), jig, 1.1);
		const first = warp(E);
		const second = warp(2 * E) - first;
		const third = warp(3 * E) - warp(2 * E);
		expect(first / second).toBeCloseTo(1.1, 9);
		expect(second).toBeCloseTo(third, 9);
		expect(warp(3 * E)).toBeCloseTo(3 * E, 9);
	});

	it('is the identity at 1 (Even)', () => {
		const warp = liltWarp(groups, g, 1);
		for (let t = 0; t <= total; t += 1 / 48) expect(warp(t)).toBe(t);
	});

	it('reverses below 1', () => {
		const warp = liltWarp(groups, g, 0.5);
		expect(warp(E)).toBeCloseTo((2 / 3) * E, 9);
		expect(warp(1 + E)).toBeLessThan(1 + E);
		expect(formatLilt(0.5)).toBe('1:2');
		expect(formatLilt(1 / 1.5)).toBe('1:1.5');
	});

	it('formats, clamps and notches the ratio', () => {
		expect(formatLilt(1)).toBe('Even');
		expect(formatLilt(1.5)).toBe('1.5:1');
		expect(formatLilt(1.33)).toBe('1.33:1');
		expect(clampLilt(5)).toBe(2);
		expect(clampLilt(0.1)).toBe(0.5);
		expect(clampLilt('x')).toBe(1);
		expect(clampLilt(-1)).toBe(1);
		// Symmetric notches on a log scale, Even in the middle.
		const mid = (LILT_NOTCHES.length - 1) / 2;
		expect(LILT_NOTCHES[mid]).toBe(1);
		expect(LILT_NOTCHES[0]).toBe(0.5);
		expect(LILT_NOTCHES.at(-1)).toBe(2);
		for (let i = 1; i < LILT_NOTCHES.length; i++)
			expect(LILT_NOTCHES[i]).toBeGreaterThan(LILT_NOTCHES[i - 1]);
		expect(LILT_NOTCHES[liltNotch(1.5)]).toBe(1.5);
		expect(LILT_NOTCHES[liltNotch(1.1)]).toBe(1.1);
		expect(liltNotch(1)).toBe(mid);
		expect(LILT_NOTCHES[liltNotch(1.52)]).toBe(1.5);
	});

	it('scales triplets and notes between grid lines consistently', () => {
		const warp = liltWarp(groups, g, 1.4);
		// A triplet of quavers over a crotchet: still in order, still ending on the next group.
		const triplet = [0, 1 / 12, 2 / 12, 3 / 12].map(warp);
		expect(triplet[3]).toBeCloseTo(0.25, 9);
		expect(triplet[1]).toBeGreaterThan(1 / 12);
		expect(triplet[2]).toBeGreaterThan(triplet[1]);
	});

	it('leaves a pickup’s partial group alone', () => {
		const jig = grid(6, 8);
		const b = bars(2, 6 / 8, 2 * E);
		const warp = liltWarp(beatGroups(b.starts, b.total, jig), jig, 2);
		expect(warp(E)).toBe(E);
		expect(warp(2 * E + E)).toBeGreaterThan(3 * E);
	});
});

const settings = (h: Partial<Humanize>): Humanize => ({ ...HUMANIZE_OFF, ...h });
/** A bar of reel quavers at velocity 90, after a crotchet pickup and a grace note. */
function reelTrack(): NoteEvent[] {
	const notes: NoteEvent[] = [
		{ cmd: 'program' },
		{ cmd: 'note', start: 0, duration: 0.25, volume: 90 }
	];
	for (let i = 0; i < 8; i++)
		notes.push({ cmd: 'note', start: 0.25 + i * E, duration: E, volume: 90 });
	notes.push({ cmd: 'note', start: 0.5, duration: 1 / 32, volume: 60, style: 'grace' });
	return notes;
}
const input = (tracks: NoteEvent[][], h: Partial<Humanize>, num = 4, den = 4) => ({
	tracks,
	meter: { num, den },
	barStarts: [0, 0.25],
	total: 1.25,
	copies: 1,
	settings: settings(h)
});

describe('humanizing notes', () => {
	it('changes nothing when off, or for a meter it doesn’t know', () => {
		const tracks = [reelTrack()];
		expect(humanizeNotes(input(tracks, HUMANIZE_OFF))).toEqual([]);
		expect(tracks).toEqual([reelTrack()]);
		expect(humanizeNotes(input(tracks, { lilt: 1.4, accent: 50, attack: 50 }, 7, 8))).toEqual([]);
		expect(tracks).toEqual([reelTrack()]);
	});

	it('scales velocities by beat emphasis: the downbeat most, the middle of the bar less', () => {
		const tracks = [reelTrack()];
		humanizeNotes(input(tracks, { accent: 40 }));
		const v = tracks[0].filter((n) => n.cmd === 'note' && !n.style).map((n) => n.volume);
		// The pickup crotchet (beat 4, neutral), then a bar: 1 ×1.2, 5 ×1.14, 3 and 7 neutral, the
		// off-beat quavers ×(1 − 0.2 × 0.425).
		expect(v).toEqual([90, 108, 82, 90, 82, 103, 82, 90, 82]);
		// Grace notes are left alone.
		expect(tracks[0].at(-1)?.volume).toBe(60);
		// Negative: the reverse.
		const neg = [reelTrack()];
		humanizeNotes(input(neg, { accent: -40 }));
		expect(neg[0][2].volume).toBe(72);
		expect(neg[0][3].volume).toBe(98);
		// In a jig: 1 and 4 up, the rest a little down.
		const jig: NoteEvent[][] = [
			[0, 1, 2, 3].map((i) => ({ cmd: 'note', start: i * E, duration: E, volume: 90 }))
		];
		humanizeNotes({ ...input(jig, { accent: 40 }, 6, 8), barStarts: [0], total: 6 / 8 });
		expect(jig[0].map((n) => n.volume)).toEqual([108, 82, 82, 103]);
	});

	it('clamps velocities to 1–127', () => {
		const tracks: NoteEvent[][] = [
			[
				{ cmd: 'note', start: 0.25, duration: E, volume: 120 },
				{ cmd: 'note', start: 0.375, duration: E, volume: 1 }
			]
		];
		humanizeNotes(input(tracks, { accent: 100 }));
		expect(tracks[0].map((n) => n.volume)).toEqual([127, 1]);
	});

	it('moves and resizes notes with the lilt, across every track', () => {
		const melody = reelTrack();
		const bass: NoteEvent[] = [
			{ cmd: 'note', start: 0.25, duration: 0.25, volume: 70 },
			{ cmd: 'note', start: 0.375, duration: E, volume: 70 }
		];
		humanizeNotes(input([melody, bass], { lilt: 2 }));
		// Strong quaver: same start, 4/3 as long; the weak one after it starts later, 2/3 as long.
		expect(melody[2]).toMatchObject({ start: 0.25 });
		expect(melody[2].duration).toBeCloseTo(E * (4 / 3), 5);
		expect(melody[3].start).toBeCloseTo(0.25 + E * (4 / 3), 5);
		expect(melody[3].duration).toBeCloseTo(E * (2 / 3), 5);
		// Crotchets on the beat don't change; the bass's off-beat quaver moves with the melody's.
		expect(bass[0]).toMatchObject({ start: 0.25, duration: 0.25 });
		expect(bass[1].start).toBeCloseTo(melody[3].start as number, 9);
		// The pickup crotchet is a whole group: unchanged.
		expect(melody[1]).toMatchObject({ start: 0, duration: 0.25 });
	});

	it('returns the emphasized onsets, after the lilt, with the attack scaled by emphasis', () => {
		const tracks = [reelTrack()];
		expect(humanizeNotes(input(tracks, { lilt: 1.4, accent: 0 }))).toEqual([]);
		// Quaver 1 of the bar (at 1/4) gets it all, quaver 5 (at 3/4) 0.7 of it; the rest none.
		const onsets = humanizeNotes(input([reelTrack()], { lilt: 1.4, attack: 30 }));
		expect(onsets).toEqual([
			{ at: 0.25, amount: 30 },
			{ at: 0.75, amount: 21 }
		]);
		// A negative attack still shapes the emphasized onsets (fading them in), never the others.
		expect(humanizeNotes(input([reelTrack()], { attack: -30 }))).toEqual([
			{ at: 0.25, amount: -30 },
			{ at: 0.75, amount: -21 }
		]);
	});
});

describe('attack', () => {
	const rate = 1000;
	const at = (times: number[], amount: number) => times.map((t) => ({ at: t, amount }));
	const window = ATTACK_SECONDS * rate;
	const ones = () => new Float32Array(400).fill(1);

	it('boosts the start of strong notes and eases back', () => {
		const samples = ones();
		shapeAttack(samples, rate, at([0.1, 0.3], 100));
		expect(samples[99]).toBe(1);
		expect(samples[100]).toBeCloseTo(3, 5);
		expect(samples[100 + window / 2]).toBeGreaterThan(1);
		expect(samples[100 + window / 2]).toBeLessThan(samples[100]);
		expect(samples[100 + window]).toBe(1);
		expect(samples[300]).toBeCloseTo(3, 5);
		// Gentler with a smaller setting.
		const light = ones();
		shapeAttack(light, rate, at([0.1], 15));
		expect(light[100]).toBeCloseTo(1.3, 5);
	});

	it('fades strong notes in with a negative setting', () => {
		const samples = ones();
		shapeAttack(samples, rate, at([0.1], -100));
		expect(samples[100]).toBe(0);
		expect(samples[110]).toBeGreaterThan(0);
		expect(samples[120]).toBeGreaterThan(samples[110]);
		expect(samples[100 + window]).toBe(1);
	});

	it('ends each onset’s shaping at the next', () => {
		const samples = ones();
		shapeAttack(samples, rate, at([0.1, 0.12], 100));
		expect(samples[119]).toBeLessThan(3);
		expect(samples[120]).toBeCloseTo(3, 5);
	});

	it('changes nothing at 0', () => {
		const samples = ones();
		shapeAttack(samples, rate, at([0.1, 0.2], 0));
		expect(samples).toEqual(ones());
	});
});

describe('settings', () => {
	it('normalizes stored settings', () => {
		expect(normalizeHumanize(undefined)).toEqual(HUMANIZE_OFF);
		expect(normalizeHumanize({ style: 'oldtime', lilt: 400, accent: 'x', attack: -12.4 })).toEqual({
			lilt: 2,
			accent: 0,
			attack: -12
		});
		expect(normalizeHumanize({ lilt: 1.5, accent: -20, attack: 0 })).toEqual({
			lilt: 1.5,
			accent: -20,
			attack: 0
		});
		expect(isHumanizeOff(HUMANIZE_OFF)).toBe(true);
		expect(isHumanizeOff({ lilt: 1.1, accent: 0, attack: 0 })).toBe(false);
		expect(isHumanizeOff({ lilt: 1, accent: -5, attack: 0 })).toBe(false);
	});

	it('keys renderings only when it changes something', () => {
		expect(humanizeKey(HUMANIZE_OFF)).toBeUndefined();
		expect(humanizeKey({ lilt: 1.5, accent: -20, attack: 0 })).toBe('he1.5,-20,0');
		expect(humanizeKey({ lilt: 1, accent: 30, attack: 10 })).toBe('he1,30,10');
		expect(humanizeKey({ lilt: 1 / 1.5, accent: 0, attack: 0 })).toBe('he0.667,0,0');
	});
});

/** Reel steps (8 in twos) with some steps edited. */
const reelSteps = (edits: Record<number, Partial<Step>>): FeelSteps =>
	stepsFrom(
		2,
		8,
		Array.from({ length: 8 }, (_, i) => ({ ...NEUTRAL_STEP, ...edits[i] }))
	) as FeelSteps;

describe('steps: composing with the macros', () => {
	it('adds manual deltas to what the macros make of each step', () => {
		const steps = reelSteps({ 1: { offset: 0.1, gain: 1.5, attack: 20 }, 2: { attack: -100 } });
		const h = settings({ lilt: 2, accent: 40, attack: 50, steps });
		const eff = composeSteps(h, 2, 8);
		const lilt = liltStarts(2, 8, 2);
		// Lilt 2:1 in a reel: the strong quaver 4/3 long, the weak one starting there.
		expect(lilt[1]).toBeCloseTo(4 / 3, 9);
		expect(eff[1].start).toBeCloseTo(4 / 3 + 0.1, 9);
		expect(eff[3].start).toBeCloseTo(2 + 4 / 3, 9);
		// Gain: the accent's (an off-beat quaver: 1 − 0.2 × 0.425) × the manual gain.
		expect(eff[1].gain).toBeCloseTo((1 - 0.2 * 0.425) * 1.5, 9);
		expect(eff[0].gain).toBeCloseTo(1.2, 9);
		expect(eff[4].gain).toBeCloseTo(1 + 0.2 * SECONDARY, 9);
		// Attack: the macro × the emphasis (quaver 3 is a neutral beat), plus the manual, clamped.
		expect(eff[0].attack).toBe(50);
		expect(eff[1].attack).toBe(20);
		expect(eff[2].attack).toBe(-100);
		expect(eff[3].attack).toBe(0);
		expect(eff[4].attack).toBeCloseTo(50 * SECONDARY, 9);
		// Length 1: sounds up to the next step.
		expect(eff[1].end).toBeCloseTo(eff[2].start, 9);
	});

	it('moving a slider changes the effective steps but keeps the manual deltas', () => {
		const steps = reelSteps({ 1: { offset: 0.2, gain: 0.5 } });
		const before = composeSteps(settings({ lilt: 1, accent: 0, steps }), 2, 8);
		const after = composeSteps(settings({ lilt: 1.5, accent: 60, steps }), 2, 8);
		expect(after[1].start).not.toBeCloseTo(before[1].start, 3);
		expect(after[1].gain).not.toBeCloseTo(before[1].gain, 3);
		expect(after[1].manual).toEqual(before[1].manual);
		expect(after[1].manual).toMatchObject({ offset: 0.2, gain: 0.5 });
		// …and editing a step leaves the macros alone.
		const edited = withStep(settings({ lilt: 1.5, accent: 60 }), 2, 8, 3, { gain: 1.2 });
		expect(edited).toMatchObject({ lilt: 1.5, accent: 60, attack: 0 });
		expect(composeSteps(edited, 2, 8)[3].manual.gain).toBe(1.2);
	});

	it('keeps neighbouring starts apart, across the bar line too', () => {
		// Lilt 1:2 makes the strong quaver 2/3 long; pull the next one back half a quaver.
		const steps = reelSteps({ 1: { offset: -0.5 }, 7: { offset: 0.5 }, 0: { offset: -0.5 } });
		const eff = composeSteps(settings({ lilt: 0.5, steps }), 2, 8);
		for (let i = 1; i < 8; i++)
			expect(eff[i].start - eff[i - 1].start).toBeGreaterThanOrEqual(MIN_STEP_GAP - 1e-9);
		expect(eff[0].start + 8 - eff[7].start).toBeGreaterThanOrEqual(MIN_STEP_GAP - 1e-9);
		// The range a drag is clamped to says the same.
		const [lo, hi] = offsetRange(settings({ lilt: 0.5 }), 2, 8, 1);
		expect(liltStarts(2, 8, 0.5)[1] + lo).toBeCloseTo(MIN_STEP_GAP, 9);
		expect(hi).toBe(0.5);
	});
});

describe('steps: the warp', () => {
	const g = grid(4, 4);
	// A crotchet pickup, three bars, a shortened last bar of six quavers.
	const starts = [0, 0.25, 1.25, 2.25, 3.25];
	const total = 3.25 + 0.75;
	const groups = beatGroups(starts, total, g, 1);
	const steps = reelSteps({ 0: { offset: 0.3 }, 1: { offset: -0.2 }, 7: { offset: 0.5 } });

	it('is increasing and continuous everywhere, across bar lines', () => {
		const warp = stepWarp(groups, g, settings({ lilt: 1.5, steps }), total);
		let prev = -Infinity;
		const dt = 1 / 512;
		for (let t = 0; t <= total + 1e-9; t += dt) {
			const w = warp(t);
			expect(w).toBeGreaterThan(prev);
			// No jumps: a step of dt moves it by at most a few times dt.
			if (prev > -Infinity) expect(w - prev).toBeLessThan(dt * 4);
			prev = w;
		}
		expect(warp(0)).toBeGreaterThanOrEqual(0);
	});

	it('puts each step where composeSteps does, every bar', () => {
		const h = settings({ lilt: 1.5, steps });
		const warp = stepWarp(groups, g, h, total);
		const eff = composeSteps(h, 2, 8);
		for (const bar of [0.25, 1.25, 2.25])
			for (let i = 0; i < 8; i++) expect(warp(bar + i * E)).toBeCloseTo(bar + eff[i].start * E, 9);
		// The bar line goes where the next bar's first step goes.
		expect(warp(1.25)).toBeCloseTo(1.25 + 0.3 * E, 9);
	});

	it('never moves anything before 0', () => {
		const early = reelSteps({ 0: { offset: -0.5 } });
		const warp = stepWarp(beatGroups([0], 1, g), g, settings({ steps: early }), 1);
		expect(warp(0)).toBe(0);
		expect(warp(E)).toBeGreaterThan(0);
	});

	it('is the lilt alone without offsets', () => {
		const h = settings({ lilt: 1.5, steps: reelSteps({ 2: { gain: 0.5 } }) });
		const warp = stepWarp(groups, g, h, total);
		const lilt = liltWarp(groups, g, 1.5);
		for (let t = 0; t < total; t += 1 / 64) expect(warp(t)).toBe(lilt(t));
	});
});

describe('steps: rendering notes', () => {
	it('moves, accents, shapes and shortens notes per step', () => {
		const tracks = [reelTrack()];
		const steps = reelSteps({ 1: { offset: 0.2, gain: 1.5, attack: 40, length: 0.5 } });
		const onsets = humanizeNotes(input(tracks, { steps }));
		const second = tracks[0][3];
		// The bar's second quaver: a fifth of a quaver late, half as long, louder.
		expect(second.start).toBeCloseTo(0.25 + 1.2 * E, 6);
		expect(second.duration).toBeCloseTo(0.5 * 0.8 * E, 6);
		expect(second.volume).toBe(127);
		// Every onset is listed, with its own amount (0 ends the shaping before it).
		expect(onsets.find((o) => Math.abs(o.at - second.start!) < 1e-6)?.amount).toBe(40);
		expect(onsets.find((o) => o.at === 0.25)?.amount).toBe(0);
	});

	it('interpolates gain, attack and length for notes between steps', () => {
		// Quaver triplet over steps 0 and 1 of the bar: the middle note is between them.
		const third = E * (2 / 3);
		const track: NoteEvent[] = [0, 1, 2].map((i) => ({
			cmd: 'note',
			start: i * third,
			duration: third,
			volume: 80
		}));
		const steps = reelSteps({ 0: { gain: 0.5, attack: 20 }, 1: { gain: 1.5, attack: 60 } });
		const onsets = humanizeNotes({
			tracks: [track],
			meter: { num: 4, den: 4 },
			barStarts: [0],
			total: 1,
			copies: 1,
			settings: settings({ steps })
		});
		// The middle note starts 2/3 of the way from step 0 to step 1.
		expect(track[1].volume).toBe(Math.round(80 * (0.5 + (2 / 3) * 1)));
		expect(onsets[1].amount).toBe(Math.round(20 + (2 / 3) * 40));
		// The last starts 1/3 of the way from step 1 to step 2 (neutral).
		expect(track[2].volume).toBe(Math.round(80 * (1.5 - (1 / 3) * 0.5)));
	});

	it('a note over several steps takes the length of the step its end falls in', () => {
		const track: NoteEvent[] = [{ cmd: 'note', start: 0, duration: 2 * E, volume: 80 }];
		const steps = reelSteps({ 0: { length: 0.3 }, 1: { length: 0.5 } });
		humanizeNotes({
			tracks: [track],
			meter: { num: 4, den: 4 },
			barStarts: [0],
			total: 1,
			copies: 1,
			settings: settings({ steps })
		});
		expect(track[0].duration).toBeCloseTo(E + 0.5 * E, 6);
	});
});

describe('steps: remapping and storage', () => {
	it('tiles steps over a bar of the same group size', () => {
		const reel = reelSteps({ 0: { gain: 0.5 }, 1: { gain: 1.5 }, 2: { gain: 0.9 } });
		// 2/4 (4 steps): groups 0 and 1 of the reel's.
		expect(remapSteps(reel, 2, 4).map((s) => s.gain)).toEqual([0.5, 1.5, 0.9, 1]);
		// 3/2 (12 steps): the reel's four groups, then again from its first.
		expect(remapSteps(reel, 2, 12).map((s) => s.gain)).toEqual([
			0.5, 1.5, 0.9, 1, 1, 1, 1, 1, 0.5, 1.5, 0.9, 1
		]);
		expect(isRemapped(reel, 2, 8)).toBe(false);
		expect(isRemapped(reel, 2, 4)).toBe(true);
	});

	it('remaps between 4/4 and 6/8: first to first, the rest from the last', () => {
		const reel = reelSteps({
			0: { gain: 0.5 },
			1: { gain: 1.5 },
			2: { gain: 0.8 },
			3: { gain: 1.2 }
		});
		// A jig bar: two groups of three, from the reel's first two groups.
		expect(remapSteps(reel, 3, 6).map((s) => s.gain)).toEqual([0.5, 1.5, 1.5, 0.8, 1.2, 1.2]);
		const jig = stepsFrom(
			3,
			6,
			[0.5, 1.5, 0.7, 0.9, 1.1, 1.3].map((gain) => ({ ...NEUTRAL_STEP, gain }))
		)!;
		// A reel bar from a jig's: each pair takes the jig group's first and last.
		expect(remapSteps(jig, 2, 8).map((s) => s.gain)).toEqual([
			0.5, 0.7, 0.9, 1.3, 0.5, 0.7, 0.9, 1.3
		]);
		// The first edit stores the steps for the meter being edited.
		const edited = withStep(settings({ steps: jig }), 2, 8, 2, { gain: 2 });
		expect(edited.steps).toMatchObject({ group: 2, n: 8 });
		expect(edited.steps!.s[2][2]).toBe(2);
		expect(edited.steps!.s[1][2]).toBe(0.7);
	});

	it('normalizes stored steps', () => {
		expect(normalizeSteps(undefined)).toBeUndefined();
		expect(normalizeSteps({ group: 4, n: 8, s: [] })).toBeUndefined();
		expect(normalizeSteps({ group: 2, n: 7, s: [] })).toBeUndefined();
		expect(normalizeSteps({ group: 2, n: 8, s: 'x' })).toBeUndefined();
		// All neutral: none.
		expect(normalizeSteps({ group: 2, n: 4, s: [[0, 1, 1, 0]] })).toBeUndefined();
		const n = normalizeSteps({
			group: 2,
			n: 4,
			s: [[9, 0, 5, 300], 'bad', [0.123456, 1.004, 1, -0.4], [0, 1, 1]]
		})!;
		expect(n).toEqual({
			group: 2,
			n: 4,
			s: [
				[0.5, 0.2, 2, 100],
				[0, 1, 1, 0],
				[0.12, 1, 1, 0],
				[0, 1, 1, 0]
			]
		});
		expect(normalizeHumanize({ lilt: 1, steps: n }).steps).toEqual(n);
	});

	it('keys steps by a hash, only when there are any', () => {
		const steps = reelSteps({ 1: { offset: 0.1 } });
		const key = humanizeKey({ lilt: 1, accent: 30, attack: 10, steps });
		expect(key).toMatch(/^he1,30,10;f[0-9a-f]{8}$/);
		expect(humanizeKey({ lilt: 1, accent: 0, attack: 0, steps })).toMatch(/^he1,0,0;f/);
		expect(
			humanizeKey({ lilt: 1, accent: 30, attack: 10, steps: reelSteps({ 1: { offset: 0.2 } }) })
		).not.toBe(key);
		expect(isHumanizeOff({ ...HUMANIZE_OFF, steps })).toBe(false);
		expect(humanizeKey({ lilt: 1, accent: 30, attack: 10 })).toBe('he1,30,10');
	});
});

describe('beat emphasis', () => {
	/** The weights of a meter's bar, rounded for comparing. */
	const weights = (num: number, den: number) => {
		const g = grid(num, den);
		return emphasisWeights(g.group, Math.round(g.measure / g.unit), g.beat).map(
			(w) => Math.round(w * 1000) / 1000 || 0
		);
	};
	const S = SECONDARY;

	it('puts the downbeat first and the middle of the bar second, in even numbers of beats', () => {
		// 4/4 and 2/2: quavers 1 and 5; 3 and 7 are neutral; the off-beats share the rest.
		const off = -(1 + S) / 4;
		expect(weights(4, 4)).toEqual(
			[1, off, 0, off, S, off, 0, off].map((w) => Math.round(w * 1000) / 1000)
		);
		expect(weights(2, 2)).toEqual(weights(4, 4));
		// 2/4: 1 and 3.
		expect(weights(2, 4)).toEqual(
			[1, -(1 + S) / 2, S, -(1 + S) / 2].map((w) => Math.round(w * 1000) / 1000)
		);
		// 6/8: 1 and 4.
		const j = Math.round((-(1 + S) / 4) * 1000) / 1000;
		expect(weights(6, 8)).toEqual([1, j, j, S, j, j]);
		// 12/8: 1 and 7; 4 and 10 neutral.
		const w12 = weights(12, 8);
		expect([w12[0], w12[3], w12[6], w12[9]]).toEqual([1, 0, S, 0]);
		expect(w12[1]).toBeCloseTo(-(1 + S) / 8, 2);
	});

	it('gives every other beat the secondary weight in odd numbers of beats', () => {
		// 3/4: 1, 3, 5.
		const w34 = weights(3, 4);
		expect([w34[0], w34[2], w34[4]]).toEqual([1, S, S]);
		expect(w34[1]).toBeCloseTo(-(1 + 2 * S) / 3, 3);
		// 9/8: 1, 4, 7.
		const w98 = weights(9, 8);
		expect([w98[0], w98[3], w98[6]]).toEqual([1, S, S]);
		expect(w98[1]).toBeCloseTo(-(1 + 2 * S) / 6, 3);
		// 3/2: minim beats 1, 5, 9; the crotchets between them neutral.
		const w32 = weights(3, 2);
		expect([w32[0], w32[4], w32[8], w32[2], w32[6], w32[10]]).toEqual([1, S, S, 0, 0, 0]);
		// One beat (3/8): only the downbeat.
		expect(weights(3, 8)).toEqual([1, -0.5, -0.5]);
	});

	it('sums to 0, so the level stays about the same', () => {
		for (const [num, den] of [
			[4, 4],
			[2, 4],
			[3, 4],
			[6, 8],
			[9, 8],
			[12, 8],
			[3, 2]
		]) {
			const g = grid(num, den);
			const w = emphasisWeights(g.group, Math.round(g.measure / g.unit), g.beat);
			expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 9);
		}
	});

	it('counts a pickup from the end of the bar', () => {
		// A crotchet pickup in a reel ("D2|") is beat 4 (neutral); quaver 7 of a jig bar ("AB|", 2
		// quavers) is the off-beat before the downbeat.
		const tracks: NoteEvent[][] = [
			[
				{ cmd: 'note', start: 0, duration: E, volume: 90 },
				{ cmd: 'note', start: E, duration: E, volume: 90 },
				{ cmd: 'note', start: 2 * E, duration: E, volume: 90 }
			]
		];
		humanizeNotes({
			tracks,
			meter: { num: 6, den: 8 },
			barStarts: [0, 2 * E],
			total: 2 * E + 6 / 8,
			copies: 1,
			settings: settings({ accent: 40 })
		});
		// Quavers 5 and 6 of the bar (off-beats), then its downbeat.
		expect(tracks[0].map((n) => n.volume)).toEqual([82, 82, 108]);
	});

	it('never takes a velocity to nothing', () => {
		for (const w of [-0.85, -0.8, -0.425]) expect(accentGain(100, w)).toBeGreaterThan(0.5);
		expect(accentGain(-100, 1)).toBe(0.5);
		expect(accentGain(100, -10)).toBeGreaterThan(0);
	});
});
