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

/** Snapping while dragging: how close (px of pointer travel, at the current ratio) pulls in. */
export const SNAP_PART_PX = 8;
export const SNAP_BAR_PX = 5;
/** Bars snap (and show) only this fine or finer; parts at any ratio. */
export const SNAP_BAR_RATIO = 1 / 4;

/**
 * The index of the time in `times` nearest `time`, if it's within `threshold` seconds (else -1).
 * The threshold is pixels of pointer travel × seconds per pixel at full speed × the ratio, so a
 * mark pulls in the same distance under the finger at any ratio.
 */
export function nearestWithin(times: readonly number[], time: number, threshold: number): number {
	let best = -1;
	let bestDistance = threshold;
	times.forEach((t, i) => {
		const d = Math.abs(t - time);
		if (d <= bestDistance) {
			best = i;
			bestDistance = d;
		}
	});
	return best;
}

export interface Snap {
	time: number;
	/** The index of the part start snapped to, if any. */
	part?: number;
	/** The index of the bar start snapped to, if any (only when no part is near). */
	bar?: number;
}

/**
 * Where a drag's `raw` time (accumulated from the pointer, never snapped itself, so snapping
 * doesn't fight the drag) lands: on an end of the bar (`ends`: its start and end) within
 * `SNAP_PART_PX` and no further than the nearest part start, so a mark just inside a trim can't
 * make its end unreachable; else on a part
 * start within `SNAP_PART_PX`, else at `SNAP_BAR_RATIO` or finer on a bar start within
 * `SNAP_BAR_PX`, else where it is.
 */
export function snapTime(
	raw: number,
	parts: readonly number[],
	bars: readonly number[],
	ratio: number,
	secondsPerPixel: number,
	ends: readonly number[] = []
): Snap {
	const perPx = secondsPerPixel * ratio;
	const end = nearestWithin(ends, raw, SNAP_PART_PX * perPx);
	const part = nearestWithin(parts, raw, SNAP_PART_PX * perPx);
	const nearer = (a: number, b: number) => Math.abs(a - raw) <= Math.abs(b - raw);
	if (end >= 0 && (part < 0 || nearer(ends[end], parts[part]))) {
		// Still that part, if one starts right there.
		const on = parts.findIndex((p) => Math.abs(p - ends[end]) < 1e-3);
		return on >= 0 ? { time: ends[end], part: on } : { time: ends[end] };
	}
	if (part >= 0) return { time: parts[part], part };
	if (ratio <= SNAP_BAR_RATIO) {
		const bar = nearestWithin(bars, raw, SNAP_BAR_PX * perPx);
		if (bar >= 0) return { time: bars[bar], bar };
	}
	return { time: raw };
}

/**
 * Coalesces a drag's seeks: the latest target is sought at most once per animation frame, and no
 * sooner than `interval` ms after the one before (a YouTube video seeks over the network), and
 * `flush` seeks a pending target at once (the drag's release). Each target replaces the last, so
 * a fast drag costs the media a handful of seeks, not one per pointer event.
 */
export class SeekQueue {
	#seek: (time: number) => void;
	#frame: (callback: () => void) => number;
	#cancelFrame: (handle: number) => void;
	#now: () => number;
	#pending?: number;
	#handle?: number;
	#last = -Infinity;
	interval: number;

	constructor(
		seek: (time: number) => void,
		{
			interval = 0,
			frame = (cb: () => void) => requestAnimationFrame(cb),
			cancelFrame = (h: number) => cancelAnimationFrame(h),
			now = () => performance.now()
		}: {
			interval?: number;
			frame?: (callback: () => void) => number;
			cancelFrame?: (handle: number) => void;
			now?: () => number;
		} = {}
	) {
		this.#seek = seek;
		this.interval = interval;
		this.#frame = frame;
		this.#cancelFrame = cancelFrame;
		this.#now = now;
	}

	/** Whether a target is waiting to be sought. */
	get pending(): boolean {
		return this.#pending !== undefined;
	}

	/** Seeks `time` soon (replacing any target still waiting). */
	request(time: number) {
		this.#pending = time;
		this.#handle ??= this.#frame(() => this.#tick());
	}

	#tick() {
		this.#handle = undefined;
		if (this.#pending === undefined) return;
		if (this.#now() - this.#last < this.interval) {
			this.#handle = this.#frame(() => this.#tick());
			return;
		}
		this.#send();
	}

	#send() {
		const time = this.#pending!;
		this.#pending = undefined;
		this.#last = this.#now();
		this.#seek(time);
	}

	/** Seeks the waiting target now, if there is one. */
	flush() {
		this.#stop();
		if (this.#pending !== undefined) this.#send();
	}

	/** Seeks `time` now: a jump (pressing on the bar), not a drag. */
	now(time: number) {
		this.#pending = time;
		this.flush();
	}

	/** Forgets a waiting target without seeking it. */
	cancel() {
		this.#stop();
		this.#pending = undefined;
	}

	#stop() {
		if (this.#handle !== undefined) this.#cancelFrame(this.#handle);
		this.#handle = undefined;
	}
}
