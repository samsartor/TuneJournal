/**
 * Fine scrubbing for the player's edge scrub bar (PLAN.md §6.6), like iOS's: while dragging, the
 * further the pointer rises above the bar, the less a horizontal pixel moves the playhead.
 * Pure helpers, so the curve and the clamping are testable without a DOM.
 */

/** How far above the bar (px) each ratio starts. Steps rather than a slope, so it can be named. */
export const FINE_SCRUB_STEPS: readonly { rise: number; ratio: number; label: string }[] = [
	{ rise: 0, ratio: 1, label: '' },
	{ rise: 48, ratio: 1 / 2, label: '½×' },
	{ rise: 112, ratio: 1 / 4, label: '¼×' },
	{ rise: 176, ratio: 1 / 8, label: '⅛×' }
];

/** The step for a pointer `rise` px above the bar (negative: below it, so full speed). */
export function scrubStep(rise: number): (typeof FINE_SCRUB_STEPS)[number] {
	let step = FINE_SCRUB_STEPS[0];
	for (const s of FINE_SCRUB_STEPS) if (rise >= s.rise) step = s;
	return step;
}

/** The time under `x` px across a bar `width` px wide, spanning `start`–`end`. */
export function timeAtX(x: number, width: number, start: number, end: number): number {
	if (!(width > 0)) return start;
	const f = Math.min(Math.max(x / width, 0), 1);
	return start + f * (end - start);
}

/**
 * Move `time` by a horizontal drag of `dx` px at `ratio`, on a bar where a pixel is
 * `secondsPerPixel` at full speed, kept within `start`–`end`. Relative, so a change of ratio
 * mid-drag never jumps.
 */
export function scrubBy(
	time: number,
	dx: number,
	ratio: number,
	secondsPerPixel: number,
	start: number,
	end: number
): number {
	return Math.min(Math.max(time + dx * ratio * secondsPerPixel, start), end);
}
