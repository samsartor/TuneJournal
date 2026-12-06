// "Humanized" synthesized playback (PLAN.md §14 "Synth humanization"): the pure half. Folk tunes
// aren't played evenly as written. The first quaver of each pair (or three) is a little longer
// (lilt), and the main beats louder (accent) and sharper (attack) than the quavers between. This
// module works on abcjs' flat note events
// (start and duration in whole notes, volume as MIDI velocity) and on the rendered samples; the
// browser half (audio/synth.ts) applies it. Which settings apply to a tune comes from its tag
// playback profile (domain/playback.ts).
//
// The grid is the quaver. For the lilt, quavers are grouped in twos in simple meters (reels,
// hornpipes, polkas: 2/2, 4/4, 2/4, 3/4, 3/2) and in threes in compound ones (jigs, slip jigs,
// slides: 6/8, 9/8, 12/8). Accent and attack follow the bar's main beats instead (since
// 2026-12-06, `emphasisWeights`): the downbeat most, the beat at the middle of the bar (or, in
// three, the other beats) a little less, the quavers off the beats a little below average. A
// negative amount de-emphasises the beats, which makes the quavers between relatively stronger
// (an old-time feel).
//
// On top of those three macros, a profile can carry per-step edits (PLAN.md §14 "Feel view"): for
// each quaver of a bar, a start offset, a length, a gain and an attack, stored as deltas on what
// the macros make of it. `STEP_CONTROLS` lists them; `composeSteps` is the one place they meet the
// macros, for the renderer and the Feel view's roll alike.

import { hashText } from './hash.ts';

/** A meter as abcjs gives it (`getMeterFraction`). */
export interface Meter {
	num: number;
	den?: number;
}

/** The humanization settings. As written: lilt 1, accent 0, attack 0. */
export interface Humanize {
	/**
	 * The lilt as a long:short ratio: the strong quaver's length over each of the others in its
	 * group (2 = 2:1 pairs in a reel; in a jig, the first quaver against each of the other two).
	 * 1 is even; below 1 the strong quaver is the short one. From MIN_LILT to MAX_LILT.
	 */
	lilt: number;
	/** −100 to 100. The main beats louder, the quavers between softer: 100 = 1.5× on the downbeat. */
	accent: number;
	/** −100 to 100. The main beats' attack sharpened: 100 = 3× the level at the downbeat's onset. */
	attack: number;
	/** Per-step edits on top of the macros; absent when no step has been edited. */
	steps?: FeelSteps;
}

export const HUMANIZE_OFF: Humanize = { lilt: 1, accent: 0, attack: 0 };

export const MIN_LILT = 0.5;
export const MAX_LILT = 2;

/**
 * The lilt slider's notches, roughly evenly spaced on a log scale and symmetric about Even (each
 * ratio below 1 is the reciprocal of one above), so the slider has its middle at 1.
 */
const LILT_UP = [1.05, 1.1, 1.15, 1.2, 1.25, 1.33, 1.4, 1.5, 1.6, 1.75, 2];
export const LILT_NOTCHES: readonly number[] = [
	...LILT_UP.map((r) => roundLilt(1 / r)).reverse(),
	1,
	...LILT_UP
];

function roundLilt(r: number): number {
	return Math.round(r * 1000) / 1000;
}

/** The notch nearest a ratio (on the log scale): the slider's position for a stored value. */
export function liltNotch(ratio: number): number {
	let best = 0;
	for (let i = 1; i < LILT_NOTCHES.length; i++) {
		const d = Math.abs(Math.log(LILT_NOTCHES[i] / ratio));
		if (d < Math.abs(Math.log(LILT_NOTCHES[best] / ratio))) best = i;
	}
	return best;
}

/** Accent at 100: the downbeat ×1.5 velocity (k in 1 + k·w). */
const MAX_ACCENT = 0.5;
/** Attack at 100: ×3 at the onset; at −100, a fade in from silence. */
const MAX_ATTACK_BOOST = 2;
/** How long the attack shaping lasts after each onset. */
export const ATTACK_SECONDS = 0.05;

/** Times closer than this (in whole notes) are the same: abcjs rounds starts to 1e-6. */
const EPS = 1e-4;

const clampAmount = (v: unknown, fallback: number) => {
	const n = Math.round(Number(v));
	return Number.isFinite(n) ? Math.max(-100, Math.min(100, n)) : fallback;
};

/** A stored lilt ratio, clamped to MIN_LILT–MAX_LILT and rounded to 0.001. */
export function clampLilt(v: unknown, fallback = 1): number {
	const n = Number(v);
	if (!Number.isFinite(n) || n <= 0) return fallback;
	return roundLilt(Math.max(MIN_LILT, Math.min(MAX_LILT, n)));
}

/** Fills gaps and drops nonsense in stored settings. */
export function normalizeHumanize(value: unknown, defaults = HUMANIZE_OFF): Humanize {
	const v = (value && typeof value === 'object' ? value : {}) as Partial<Humanize>;
	const steps = normalizeSteps(v.steps);
	return {
		lilt: v.lilt === undefined ? defaults.lilt : clampLilt(v.lilt, defaults.lilt),
		accent: v.accent === undefined ? defaults.accent : clampAmount(v.accent, defaults.accent),
		attack: v.attack === undefined ? defaults.attack : clampAmount(v.attack, defaults.attack),
		...(steps ? { steps } : {})
	};
}

/** Whether these settings change nothing (the rendering is exactly the plain one). */
export function isHumanizeOff(h: Humanize): boolean {
	return h.lilt === 1 && h.accent === 0 && h.attack === 0 && !h.steps;
}

/**
 * The audio cache key part for these settings: none when off, so plain renderings keep the keys
 * they had before humanization existed. `he` (accent and attack by beat emphasis, 2026-12-06) sets
 * these apart from `hr` (accent on every group's first quaver) and the first version's `h20,20,15`
 * (a −100–100 lilt and no grace-note handling), whose renderings sound different.
 */
export function humanizeKey(h: Humanize): string | undefined {
	if (isHumanizeOff(h)) return undefined;
	const steps = h.steps ? `;f${stepsHash(h.steps)}` : '';
	return `he${roundLilt(h.lilt)},${h.accent},${h.attack}${steps}`;
}

const trimNumber = (n: number) => String(Number(n.toFixed(2)));

/** The lilt for people: "Even", "1.5:1", or "1:1.5" below 1. */
export function formatLilt(ratio: number): string {
	if (Math.abs(ratio - 1) < 1e-6) return 'Even';
	return ratio > 1 ? `${trimNumber(ratio)}:1` : `1:${trimNumber(1 / ratio)}`;
}

/** The beat grid of a meter, in whole notes, or undefined for meters we don't humanize. */
export interface Grid {
	/** The quaver. */
	unit: number;
	/** Quavers per group: 2 (simple meters) or 3 (compound). */
	group: number;
	/** A full bar. */
	measure: number;
	/**
	 * Quavers per main beat, for accent and attack: the meter's own beat (a crotchet in x/4, a
	 * minim in x/2, a dotted crotchet in compound meters).
	 */
	beat: number;
}

export function meterGrid(meter: Meter | undefined): Grid | undefined {
	if (!meter) return undefined;
	const num = Number(meter.num);
	const den = Number(meter.den);
	if (!(Number.isInteger(num) && num > 0)) return undefined;
	const measure = num / den;
	// Simple meters in crotchets or minims: quaver pairs.
	if (den === 4 || den === 2) return { unit: 1 / 8, group: 2, measure, beat: 8 / den };
	// Compound meters in quavers: groups of three.
	if (den === 8 && num % 3 === 0) return { unit: 1 / 8, group: 3, measure, beat: 3 };
	return undefined;
}

/**
 * One group of quavers (or part of one, in a short bar). Its first position is at `origin`; it
 * covers `[from, to)`. A pickup's group can start before the music does (`from > origin`).
 */
export interface Group {
	origin: number;
	from: number;
	to: number;
	/**
	 * The group's place in its bar (0 = the first), so its quavers are steps `index × group …` of
	 * the bar's pattern. A pickup's groups are the bar's last ones.
	 */
	index: number;
}

const near = (a: number, b: number) => Math.abs(a - b) < EPS;

/**
 * Splits a tune into groups, from where its bar lines fall (`barStarts`: the start of every bar,
 * in whole notes, the first being 0) and its length. Full (and over-long) bars are counted from
 * their start. A short bar is a pickup, counted back from its end, when it starts a time through
 * (`copies` equal times through the tune) or completes the short bar before it (a pickup inside a
 * repeat, after the shortened last bar of the part); any other short bar is counted from its start.
 */
export function beatGroups(
	barStarts: readonly number[],
	total: number,
	grid: Grid,
	copies = 1
): Group[] {
	const span = grid.unit * grid.group;
	const copyLength = total / Math.max(1, copies);
	const starts = [...barStarts.filter((t) => t >= 0 && t < total - EPS)].sort((a, b) => a - b);
	if (starts.length === 0 || !near(starts[0], 0)) starts.unshift(0);
	const groups: Group[] = [];
	let carry = 0;
	for (let i = 0; i < starts.length; i++) {
		const s = starts[i];
		const e = i + 1 < starts.length ? starts[i + 1] : total;
		const length = e - s;
		if (length < EPS) continue;
		const short = length < grid.measure - EPS;
		const copyStart = near(s, Math.round(s / copyLength) * copyLength);
		const pickup = short && (copyStart || (carry > 0 && near(carry + length, grid.measure)));
		carry = short && !pickup ? length : 0;
		if (pickup) {
			const perBar = Math.max(1, Math.round(grid.measure / span));
			const bar: Group[] = [];
			for (let origin = e - span, i = perBar - 1; origin > s - span + EPS; origin -= span, i--)
				bar.unshift({ origin, from: Math.max(origin, s), to: origin + span, index: i });
			groups.push(...bar);
		} else {
			let index = 0;
			for (let origin = s; origin < e - EPS; origin += span)
				groups.push({ origin, from: origin, to: Math.min(origin + span, e), index: index++ });
		}
	}
	return groups;
}

/** The group a time falls in (binary search; groups are in order and don't overlap). */
function groupAt(groups: readonly Group[], t: number): Group | undefined {
	let lo = 0;
	let hi = groups.length - 1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		const g = groups[mid];
		if (t < g.from - EPS) hi = mid - 1;
		else if (t >= g.to - EPS) lo = mid + 1;
		else return g;
	}
	return undefined;
}

/**
 * The lilt as a time warp: within each group, the first quaver `[origin, origin + unit)` is
 * stretched or squeezed so it is `ratio` times as long as each of the others, and the rest of the
 * group fits around it, piecewise linearly, so group boundaries (and so bar lines) stay put and the
 * order of everything is kept. Any time maps, so triplets, grace notes and notes across groups
 * scale consistently. A short group (a shortened bar's) uses the same ratio against what's left of
 * it. A group missing its first quaver (a pickup's) or with nothing after it is left as it is.
 *
 * With `n` quavers' worth after the first (1 in a reel's pair, 2 in a jig's three), the first
 * becomes `L = ratio × (1 + n) / (ratio + n)` quavers and each of the others `L / ratio`.
 */
export function liltWarp(
	groups: readonly Group[],
	grid: Grid,
	ratio: number
): (t: number) => number {
	const r = clampLilt(ratio);
	if (r === 1) return (t) => t;
	return (t) => {
		const g = groupAt(groups, t);
		if (!g || g.from > g.origin + EPS) return t;
		const p = g.origin + grid.unit;
		const rest = g.to - p;
		if (rest < EPS) return t;
		const n = rest / grid.unit;
		const first = (grid.unit * r * (1 + n)) / (r + n);
		if (t <= p) return g.origin + ((t - g.origin) * first) / grid.unit;
		return g.origin + first + ((Math.min(t, g.to) - p) * (rest + grid.unit - first)) / rest;
	};
}

// Per-step feel (PLAN.md §14 "Feel view"). The grid is one bar of quavers (`stepCount`). Each step
// has manual controls, stored as deltas on what the macros (lilt, accent, attack) make of it, so
// moving a slider keeps the manual edits and editing a step keeps the sliders. To add a control,
// add it to STEP_CONTROLS (it's stored, normalized and shown from there), then use it in
// `composeSteps` and the renderer.

/** One step's manual controls (deltas on the macros' result). */
export interface Step {
	/** Start offset in quavers, added to the lilt's start. */
	offset: number;
	/** Fraction of the time to the next step's start that the note sounds (1 = as today). */
	length: number;
	/** Velocity multiplier, on top of the accent's. */
	gain: number;
	/** −100 to 100, added to the attack macro's amount for this step. */
	attack: number;
}

export type StepField = keyof Step;

export interface StepControl {
	field: StepField;
	label: string;
	min: number;
	max: number;
	/** The value that changes nothing. */
	neutral: number;
	/** Decimal places kept when stored. */
	decimals: number;
	/** A keyboard step (arrow keys; ten with Shift). */
	step: number;
}

/** The step controls, in their stored order (`FeelSteps.s` holds tuples in this order). */
export const STEP_CONTROLS: readonly StepControl[] = [
	{ field: 'offset', label: 'Start', min: -0.5, max: 0.5, neutral: 0, decimals: 2, step: 0.01 },
	{ field: 'length', label: 'Length', min: 0.2, max: 1.5, neutral: 1, decimals: 2, step: 0.05 },
	{ field: 'gain', label: 'Gain', min: 0, max: 2, neutral: 1, decimals: 2, step: 0.05 },
	{ field: 'attack', label: 'Attack', min: -100, max: 100, neutral: 0, decimals: 0, step: 5 }
];

export const NEUTRAL_STEP: Readonly<Step> = Object.fromEntries(
	STEP_CONTROLS.map((c) => [c.field, c.neutral])
) as unknown as Step;

/** Neighbouring starts stay at least this far apart (in quavers), so notes keep their order. */
export const MIN_STEP_GAP = 0.2;
/** The most steps a bar can have (12/8, 3/2 have 12). */
const MAX_STEPS = 24;

/**
 * Per-step edits as stored in a profile: for the meter they were made on (quavers per group and
 * per bar), one tuple per step in STEP_CONTROLS order. Stored as one value (last writer wins).
 */
export interface FeelSteps {
	group: 2 | 3;
	n: number;
	s: number[][];
}

function clampControl(c: StepControl, v: unknown): number {
	const x = Number(v);
	if (!Number.isFinite(x)) return c.neutral;
	const k = 10 ** c.decimals;
	return Math.round(Math.max(c.min, Math.min(c.max, x)) * k) / k || 0;
}

/** A step with every control clamped and rounded (missing ones neutral). */
export function clampStep(step: Partial<Step>): Step {
	return Object.fromEntries(
		STEP_CONTROLS.map((c) => [c.field, clampControl(c, step[c.field] ?? c.neutral)])
	) as unknown as Step;
}

export function isNeutralStep(step: Step): boolean {
	return STEP_CONTROLS.every((c) => step[c.field] === c.neutral);
}

/**
 * Stored steps with every number clamped and rounded. A malformed step (not a list of numbers)
 * is dropped to neutral; a malformed whole (bad group or count) is dropped altogether. Steps that
 * are all neutral are absent (undefined), so an unedited profile has none.
 */
export function normalizeSteps(value: unknown): FeelSteps | undefined {
	if (!value || typeof value !== 'object') return undefined;
	const v = value as Partial<FeelSteps>;
	const group = Number(v.group);
	const n = Number(v.n);
	if (group !== 2 && group !== 3) return undefined;
	if (!Number.isInteger(n) || n < group || n > MAX_STEPS || n % group !== 0) return undefined;
	if (!Array.isArray(v.s)) return undefined;
	const steps: Step[] = [];
	for (let i = 0; i < n; i++) {
		const raw = v.s[i];
		const ok = Array.isArray(raw) && raw.every((x) => typeof x === 'number' && Number.isFinite(x));
		const step: Partial<Step> = {};
		if (ok) STEP_CONTROLS.forEach((c, j) => (step[c.field] = raw[j]));
		steps.push(clampStep(step));
	}
	return stepsFrom(group, n, steps);
}

/** Steps (one bar's worth, for this meter) as stored, or undefined when they're all neutral. */
export function stepsFrom(group: 2 | 3, n: number, steps: readonly Step[]): FeelSteps | undefined {
	const clamped = steps.map(clampStep);
	if (clamped.every(isNeutralStep)) return undefined;
	return { group, n, s: clamped.map((st) => STEP_CONTROLS.map((c) => st[c.field])) };
}

/** The key part of a profile's steps (with `;f` in humanizeKey). */
export function stepsHash(steps: FeelSteps): string {
	return hashText(JSON.stringify([steps.group, steps.n, steps.s]));
}

/** Quavers in a bar of this grid (8 in 4/4, 6 in 6/8, 12 in 3/2). */
export function stepCount(grid: Grid): number {
	return Math.round(grid.measure / grid.unit);
}

/** Whether steps stored for one meter would be remapped to play in a bar of `group`, `n`. */
export function isRemapped(steps: FeelSteps | undefined, group: number, n: number): boolean {
	return !!steps && (steps.group !== group || steps.n !== n);
}

/**
 * The manual steps for a bar of `n` quavers in groups of `group`, from steps stored for another
 * meter (or none). Same group size: tiled group-wise (the target's group g, position p takes the
 * source's group g mod groups, position p). Across group sizes, each group's first position takes
 * the source group's first, and every other position the source group's last.
 */
export function remapSteps(steps: FeelSteps | undefined, group: number, n: number): Step[] {
	const decoded = steps?.s.map((t) =>
		clampStep(Object.fromEntries(STEP_CONTROLS.map((c, j) => [c.field, t[j]])))
	);
	return Array.from({ length: n }, (_, i) => {
		if (!steps || !decoded) return { ...NEUTRAL_STEP };
		const g = Math.floor(i / group);
		const p = i % group;
		const base = (g % (steps.n / steps.group)) * steps.group;
		const from = steps.group === group ? base + p : p === 0 ? base : base + steps.group - 1;
		return { ...(decoded[from] ?? NEUTRAL_STEP) };
	});
}

/** The secondary beat's emphasis, against the downbeat's 1. */
export const SECONDARY = 0.7;
/** The least velocity factor the accent gives (a safety floor; the weights stay well above it). */
const MIN_ACCENT_GAIN = 0.1;

/** The main beat in quavers for a group size, when the meter's own isn't known: x/4 or x/8. */
export const defaultBeat = (group: number) => (group === 3 ? 3 : 2);

/**
 * How much accent and attack each step of a bar gets (PLAN.md §14, 2026-12-06), from its main
 * beats (`beat` quavers each). The downbeat has 1. With an even number of beats, the one at the
 * middle of the bar has SECONDARY and the others 0 (4/4: quavers 1 and 5; 6/8: 1 and 4; 2/4: 1
 * and 3; 12/8: 1 and 7); with an odd number, every other beat has SECONDARY (3/4, 9/8, 3/2); with
 * one, only the downbeat. In x/2 the crotchets between the minim beats count as beats with 0 too,
 * so 2/2 is weighted like 4/4. The rest share one negative weight, so the weights sum to 0 and
 * the level stays about the same.
 */
export function emphasisWeights(group: number, n: number, beat = defaultBeat(group)): number[] {
	const w = new Array<number>(n).fill(0);
	const beats = Math.max(1, Math.floor(n / beat));
	const neutral = new Set<number>();
	for (let b = 0; b < beats; b++) neutral.add(b * beat);
	// Crotchets inside a longer (minim) beat stay neutral.
	if (group === 2 && beat > 2) for (let i = 0; i < n; i += 2) neutral.add(i);
	w[0] = 1;
	if (beats > 1) {
		if (beats % 2 === 0) w[(beats / 2) * beat] = SECONDARY;
		else for (let b = 1; b < beats; b++) w[b * beat] = SECONDARY;
	}
	const rest = w.map((_, i) => i).filter((i) => !neutral.has(i));
	const positive = w.reduce((a, b) => a + b, 0);
	for (const i of rest) w[i] = -positive / rest.length;
	return w;
}

/** The accent's velocity factor for a step of weight `w`: 1 + k·w, k = accent/100 × MAX_ACCENT. */
export function accentGain(accent: number, w: number): number {
	const k = (Math.max(-100, Math.min(100, accent)) / 100) * MAX_ACCENT;
	return Math.max(MIN_ACCENT_GAIN, 1 + k * w);
}

/** The attack macro's amount for a step of weight `w`: the attack × max(w, 0). */
export function emphasisAttack(attack: number, w: number): number {
	return Math.max(-100, Math.min(100, attack)) * Math.max(w, 0);
}

/**
 * Where the lilt puts each step of a full bar, in quavers from the bar's start (as `liltWarp`
 * does for full groups): the strong quaver `r(1 + m)/(r + m)` long, the others share the rest.
 */
export function liltStarts(group: number, n: number, lilt: number): number[] {
	const r = clampLilt(lilt);
	const m = group - 1;
	const first = (r * (1 + m)) / (r + m);
	return Array.from({ length: n }, (_, i) => {
		const p = i % group;
		const base = i - p;
		return p === 0 ? base : base + first + ((p - 1) * first) / r;
	});
}

/** One step of a bar as it plays: the macros' result with the manual edits on top. */
export interface EffectiveStep {
	/** Its emphasis (`emphasisWeights`): 1 on the downbeat, SECONDARY on the next, below 0 off beats. */
	weight: number;
	/** Where the lilt alone puts it, in quavers from the bar's start. */
	liltStart: number;
	/** Where it starts: the lilt's start plus the offset, kept MIN_STEP_GAP from its neighbours. */
	start: number;
	/** Where the next step starts (the next bar's first, for the last step). */
	next: number;
	/** Where its note stops sounding: start + length × (next − start). */
	end: number;
	length: number;
	/** Velocity factor: the accent's (1 + k·weight) × the manual gain. */
	gain: number;
	/** −100 to 100: the attack macro × max(weight, 0), plus the manual attack. */
	attack: number;
	/** The manual edits it's made with (after remapping to this meter). */
	manual: Step;
	/** What the macros alone give it (the roll turns a dragged value back into a delta with these). */
	macro: { gain: number; attack: number };
}

/**
 * The effective steps of a bar of `n` quavers in groups of `group` (main beats of `beat`
 * quavers): the one place the macros and the manual steps compose, for the renderer and for
 * drawing the roll. effective start = lilt start + offset; effective gain = accent gain
 * (1 + k·w) × manual gain; effective attack = clamp(attack × max(w, 0) + manual attack). Starts
 * are kept MIN_STEP_GAP apart, across the bar line too (the first step is never moved for that).
 */
export function composeSteps(
	h: Humanize,
	group: number,
	n: number,
	beat = defaultBeat(group)
): EffectiveStep[] {
	const manual = remapSteps(h.steps, group, n);
	const lilt = liltStarts(group, n, h.lilt);
	const weights = emphasisWeights(group, n, beat);
	const starts = gapStarts(lilt.map((k, i) => k + manual[i].offset));
	return manual.map((m, i) => {
		const weight = weights[i];
		const start = starts[i];
		const next = i + 1 < n ? starts[i + 1] : starts[0] + n;
		const macro = {
			gain: accentGain(h.accent, weight),
			attack: emphasisAttack(h.attack, weight)
		};
		return {
			weight,
			liltStart: lilt[i],
			start,
			next,
			end: start + m.length * (next - start),
			length: m.length,
			gain: macro.gain * m.gain,
			attack: Math.max(-100, Math.min(100, macro.attack + m.attack)),
			manual: m,
			macro
		};
	});
}

/**
 * Starts pushed apart so each is at least MIN_STEP_GAP after the one before, and the last at
 * least that before the next bar's first (`starts[0] + n`). The first never moves.
 */
function gapStarts(raw: readonly number[]): number[] {
	const n = raw.length;
	const out = [...raw];
	for (let i = 1; i < n; i++) {
		const lo = out[i - 1] + MIN_STEP_GAP;
		const hi = out[0] + n - MIN_STEP_GAP * (n - i);
		out[i] = Math.max(lo, Math.min(hi, out[i]));
	}
	return out;
}

/**
 * The offsets step `i` can take (in quavers) with the others as they are: within the control's
 * range, and keeping MIN_STEP_GAP from its neighbours' effective starts (across the bar line too).
 */
export function offsetRange(h: Humanize, group: number, n: number, i: number): [number, number] {
	const steps = composeSteps(h, group, n);
	const off = STEP_CONTROLS[0];
	const prev = i > 0 ? steps[i - 1].start : steps[n - 1].start - n;
	const next = i + 1 < n ? steps[i + 1].start : steps[0].start + n;
	const lilt = steps[i].liltStart;
	const lo = Math.max(off.min, prev + MIN_STEP_GAP - lilt);
	const hi = Math.min(off.max, next - MIN_STEP_GAP - lilt);
	return lo <= hi ? [lo, hi] : [steps[i].manual.offset, steps[i].manual.offset];
}

/**
 * The settings with one step's manual controls changed, for a bar of this meter: the steps are
 * stored for this meter from then on (a remapped set is rewritten for it), and dropped when they
 * all come back to neutral.
 */
export function withStep<T extends Humanize>(
	h: T,
	group: 2 | 3,
	n: number,
	i: number,
	patch: Partial<Step>
): T {
	const steps = remapSteps(h.steps, group, n);
	steps[i] = clampStep({ ...steps[i], ...patch });
	const stored = stepsFrom(group, n, steps);
	const out = { ...h };
	delete out.steps;
	if (stored) out.steps = stored;
	return out;
}

/** Linear interpolation of a and b. */
const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
const mod = (i: number, n: number) => ((i % n) + n) % n;

/** A step's place in the bar pattern for a time: its index and how far towards the next it is. */
function patternAt(group: Group, grid: Grid, t: number): { i: number; f: number; onGrid: boolean } {
	const q = group.index * grid.group + (t - group.origin) / grid.unit;
	const i = Math.round(q);
	// The same tolerance as `stressAt` (in quavers), so the macros alone stress the same notes.
	if (near(q, i)) return { i, f: 0, onGrid: true };
	const lo = Math.floor(q);
	return { i: lo, f: q - lo, onGrid: false };
}

/**
 * The lilt warp with the steps' start offsets added: the effective start of every step (lilt plus
 * offset, as `composeSteps` gives it) is a knot of one piecewise-linear warp, and everything
 * between knots maps linearly, so notes between steps (triplets, graces) move with them. It
 * repeats every bar and is continuous across bar lines (a bar's end goes where the next bar's
 * first step goes); pickups and short bars use the same groups as the lilt. Nothing moves before 0,
 * and the warp stays strictly increasing, so notes keep their order even where a short bar meets
 * an odd one.
 */
export function stepWarp(
	groups: readonly Group[],
	grid: Grid,
	settings: Humanize,
	total: number
): (t: number) => number {
	const n = stepCount(grid);
	const lilt = liltWarp(groups, grid, settings.lilt);
	const steps = composeSteps(settings, grid.group, n, grid.beat);
	// The offsets as they play (after keeping the gaps), in whole notes.
	const offsets = steps.map((s) => (s.start - s.liltStart) * grid.unit);
	if (offsets.every((o) => o === 0) || groups.length === 0) return lilt;
	const last = groups[groups.length - 1];
	const offsetAt = (t: number) => {
		const g = groupAt(groups, t) ?? (t >= last.to - EPS ? last : undefined);
		if (!g) return 0;
		const { i, f } = patternAt(g, grid, t);
		return lerp(offsets[mod(i, n)], offsets[mod(i + 1, n)], f);
	};
	// Knots: every place the lilt or the offsets bend.
	const times = [0, total];
	for (const g of groups) {
		times.push(g.from, g.to, g.origin + grid.unit);
		for (let t = g.origin; t < g.to - EPS; t += grid.unit) if (t >= g.from - EPS) times.push(t);
	}
	times.sort((a, b) => a - b);
	const knots: { t: number; w: number }[] = [];
	for (const t of times) {
		if (t < -EPS || t > total + EPS) continue;
		if (knots.length && t - knots[knots.length - 1].t < EPS) continue;
		let w = Math.max(0, lilt(t) + offsetAt(t));
		const prev = knots[knots.length - 1];
		if (prev) w = Math.max(w, prev.w + MIN_SLOPE * (t - prev.t));
		knots.push({ t, w });
	}
	return (t) => {
		let lo = 0;
		let hi = knots.length - 1;
		if (t <= knots[0].t) return knots[0].w + (t - knots[0].t);
		if (t >= knots[hi].t) return knots[hi].w + (t - knots[hi].t);
		while (hi - lo > 1) {
			const mid = (lo + hi) >> 1;
			if (knots[mid].t <= t) lo = mid;
			else hi = mid;
		}
		const a = knots[lo];
		const b = knots[hi];
		return a.w + ((t - a.t) * (b.w - a.w)) / (b.t - a.t);
	};
}

/** The least a stretch of music is squeezed to (keeping the warp strictly increasing). */
const MIN_SLOPE = 0.1;

/**
 * Where a note starts in its lilt group: its first quaver ('strong'), another quaver, or off the
 * grid. (Accent and attack go by `emphasisWeights` instead, since 2026-12-06.)
 */
export type Stress = 'strong' | 'weak' | 'off';

export function stressAt(groups: readonly Group[], grid: Grid, t: number) {
	const g = groupAt(groups, t);
	if (!g) return 'off' as Stress;
	const position = (t - g.origin) / grid.unit;
	const index = Math.round(position);
	if (!near(position, index)) return 'off' as Stress;
	return (index === 0 ? 'strong' : 'weak') as Stress;
}

/** The part of an abcjs note event humanization reads and changes. */
export interface NoteEvent {
	cmd: string;
	start?: number;
	duration?: number;
	volume?: number;
	style?: string;
}

export interface HumanizeInput {
	/** abcjs' tracks (`setUpAudio().tracks`), changed in place. */
	tracks: NoteEvent[][];
	meter: Meter | undefined;
	barStarts: readonly number[];
	/** The tune's length in whole notes (`totalDuration`). */
	total: number;
	/** Times through, each starting with the same pickup. */
	copies: number;
	settings: Humanize;
}

/** Where a note's attack is shaped (after the warp), and by how much (−100 to 100). */
export interface Onset {
	at: number;
	amount: number;
}

/** A note's feel from the steps: on a step, that step's; between two, interpolated by position. */
interface NoteFeel {
	gain: number;
	attack: number;
	length: number;
}

/**
 * Applies the feel to abcjs' note events in place: the warp (lilt and step offsets), the gain
 * (accent and step gains), and the step lengths. Returns the onsets to shape the attack at (after
 * the warp, in whole notes, sorted, without duplicates). Changes nothing when the settings are
 * off or the meter isn't one we know.
 *
 * Without steps, it's the macros alone: each quaver's accent and attack by its emphasis weight,
 * off-grid notes left alone, and the attack only at onsets with some. With steps, notes
 * between steps (triplet middles, 16ths) take gain, attack and length interpolated linearly
 * between the steps around them, and every onset is listed (those with no attack only end the
 * shaping of the one before).
 *
 * Grace notes: abcjs plays them *in* their main note's time. `{g}A2` becomes a grace at A's
 * written start, taking half of A's length, and A itself starts halfway through (style 'grace' on
 * the graces, written just before the main note in the same track). So the feel of a note right
 * after a run of graces comes from where the run starts, its written position: the main note gets
 * that step's gain, attack and length, and the graces keep abcjs' own velocity and length.
 * Everything still goes through the warp at its actual time.
 */
export function humanizeNotes(input: HumanizeInput): Onset[] {
	const { settings } = input;
	const grid = meterGrid(input.meter);
	if (!grid || isHumanizeOff(settings)) return [];
	const groups = beatGroups(input.barStarts, input.total, grid, input.copies);
	const n = stepCount(grid);
	const stepped = !!settings.steps;
	const steps = composeSteps(settings, grid.group, n);
	const warp = stepped
		? stepWarp(groups, grid, settings, input.total)
		: liltWarp(groups, grid, settings.lilt);
	const warped = stepped || clampLilt(settings.lilt) !== 1;
	const weights = emphasisWeights(grid.group, n, grid.beat);
	const accented = settings.accent !== 0;

	/** The feel at a (nominal) time, or undefined where the macros alone leave a note alone. */
	const feelAt = (t: number): NoteFeel | undefined => {
		const g = groupAt(groups, t);
		if (!g) return undefined;
		const { i, f, onGrid } = patternAt(g, grid, t);
		if (!stepped) {
			if (!onGrid) return undefined;
			const w = weights[mod(i, n)];
			return {
				gain: accentGain(settings.accent, w),
				attack: emphasisAttack(settings.attack, w),
				length: 1
			};
		}
		const a = steps[mod(i, n)];
		const b = steps[mod(i + 1, n)];
		return {
			gain: lerp(a.gain, b.gain, f),
			attack: lerp(a.attack, b.attack, f),
			length: lerp(a.length, b.length, f)
		};
	};

	/** Where the step a note's end falls in starts, and its length (for notes over several steps). */
	const endStep = (start: number, end: number) => {
		const g = groupAt(groups, end - EPS);
		if (!g) return undefined;
		const q = g.index * grid.group + (end - EPS - g.origin) / grid.unit;
		const i = Math.floor(q);
		const at = g.origin + (i - g.index * grid.group) * grid.unit;
		return at > start + EPS ? { at, length: steps[mod(i, n)].length } : undefined;
	};

	const onsets = new Map<number, number>();
	for (const track of input.tracks) {
		/** The graces just played: where the first started and where the last ends. */
		let graces: { from: number; end: number } | undefined;
		for (const event of track) {
			if (event.cmd !== 'note' || event.start === undefined) continue;
			const start = event.start;
			const end = start + (event.duration ?? 0);
			let feel: NoteFeel | undefined;
			const grace = event.style === 'grace';
			if (grace) {
				if (graces && near(start, graces.end)) graces.end = end;
				else graces = { from: start, end };
			} else {
				// The main note of the graces (each note of it, for a chord) starts where they end.
				const graced = graces && near(start, graces.end);
				if (!graced) graces = undefined;
				feel = feelAt(graced ? graces!.from : start);
			}
			if (warped) {
				const s = warp(start);
				event.start = Math.round(s * 1e6) / 1e6;
				if (event.duration !== undefined) {
					let e = warp(end);
					// Articulation: the step its end falls in sets how much of it sounds.
					if (stepped && feel && !grace) {
						const last = endStep(start, end);
						const from = last ? warp(last.at) : s;
						e = from + (last ? last.length : feel.length) * (e - from);
					}
					event.duration = Math.round((e - s) * 1e6) / 1e6;
				}
			}
			if (feel && (accented || stepped) && event.volume !== undefined) {
				const v = event.volume * feel.gain;
				event.volume = Math.max(1, Math.min(127, Math.round(v)));
			}
			if (feel && (stepped || feel.attack !== 0) && !onsets.has(event.start))
				onsets.set(event.start, Math.round(feel.attack));
		}
	}
	const list = [...onsets].map(([at, amount]) => ({ at, amount })).sort((x, y) => x.at - y.at);
	return list.some((o) => o.amount !== 0) ? list : [];
}

/**
 * Shapes the attack of notes in a rendered (mixed) buffer, in place: for `ATTACK_SECONDS` after
 * each onset (in seconds), the level is multiplied by a gain that starts at `1 + boost` and eases
 * back to 1, by that onset's own amount. A positive amount makes the start of the note punchier;
 * a negative one fades it in. Each onset's shaping ends at the next one (one with no attack only
 * ends the shaping before it). An approximation of a faster or slower attack, since the samples'
 * own can't change.
 */
export function shapeAttack(
	samples: Float32Array,
	sampleRate: number,
	onsets: readonly Onset[]
): void {
	const window = Math.max(1, Math.round(ATTACK_SECONDS * sampleRate));
	for (let i = 0; i < onsets.length; i++) {
		const a = Math.max(-100, Math.min(100, onsets[i].amount)) / 100;
		if (a === 0) continue;
		const boost = a > 0 ? a * MAX_ATTACK_BOOST : a;
		const from = Math.max(0, Math.round(onsets[i].at * sampleRate));
		const next = i + 1 < onsets.length ? Math.round(onsets[i + 1].at * sampleRate) : Infinity;
		const to = Math.min(samples.length, from + window, next);
		for (let j = from; j < to; j++) {
			const x = (j - from) / window;
			samples[j] *= 1 + boost * (1 - x) * (1 - x);
		}
	}
}
