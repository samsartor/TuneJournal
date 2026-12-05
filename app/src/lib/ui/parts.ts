// Part and bar marks for the player's seek bar (PLAN.md §6.6): where each part (A, B…) starts
// every time it's played, and where each bar starts, in tune seconds at 100% as the player
// reports a synthesized tune's time. Built on the same map of the tune as following the notation
// (follow.ts), so repeats, endings and every time through land where they're heard.
//
// Parts come from the body's `P:` fields when it has them. Otherwise a part starts after a
// repeat or section bar line (`:|`, `::`, `|:`, `||`, `|]`, `[|`) and after the last of a group
// of 1st/2nd endings (as many bars as the 1st ending); a fragment shorter than half a bar (a
// pickup, or nothing between `:|` and `|:`) goes with the part after it. Parts with the same
// notes get the same letter, so the second time through is A and B again. It's a heuristic: a
// tune with no boundaries, or only one distinct part, gets no part marks (its bars still count).
//
// Marks go where measures start as played (on their first note or rest), each time through. If
// the played bar lines couldn't be matched to the written ones there are no marks at all: none is
// better than wrong ones.

import { clean, measureOf, measureText, type ScoreMap } from './follow.ts';

/** The start of one time through a part. */
export interface PartMark {
	time: number;
	label: string;
}

/** The start of a full bar (pickups aren't counted), numbered within its time through a part. */
export interface BarStart {
	time: number;
	/** 1 for the first full bar of the part's time through (or of the tune, without parts). */
	bar: number;
	part?: string;
}

export interface TuneMarks {
	parts: PartMark[];
	bars: BarStart[];
}

export type PartsMap = Pick<
	ScoreMap,
	'abc' | 'bars' | 'bodyStart' | 'played' | 'measured' | 'barSeconds' | 'partFields'
>;

/** A part as written: from `char` on, until the next one. */
interface WrittenPart {
	char: number;
	label: string;
}

/** The ending a bar line starts (`|1`, `:|2`, `[2`), if it starts one. */
function endingNumber(text: string): number | undefined {
	const m = /(\d+)/.exec(text);
	return m ? Number(m[1]) : undefined;
}

/** A repeat or section bar line: a new part starts after it. */
function isBoundary(text: string): boolean {
	return text.includes(':') || text.includes('||') || text.includes(']') || text.includes('[|');
}

/** The measures that start a part, by the bar lines alone (measure 0 always does). */
export function boundaryMeasures(abc: string, bars: PartsMap['bars']): number[] {
	const texts = bars.map((b) => abc.slice(b.startChar, b.endChar).replace(/\s+/g, ''));
	const starts = new Set([0]);
	let firstEnding: number | undefined;
	let endingLength = 1;
	texts.forEach((text, k) => {
		const n = endingNumber(text);
		if (n === undefined) {
			if (isBoundary(text)) starts.add(k + 1);
			return;
		}
		if (n === 1) {
			firstEnding = k;
			return;
		}
		// A part starts after the last ending: at a section bar line closing it, if one comes
		// within twice the 1st ending's length, else as many bars on as the 1st ending lasted.
		if (n === 2 && firstEnding !== undefined) endingLength = Math.max(1, k - firstEnding);
		for (let j = k + 1; j < texts.length && j <= k + 2 * endingLength; j++) {
			if (endingNumber(texts[j]) !== undefined) return; // another ending: it decides
			if (isBoundary(texts[j])) return; // closed explicitly (that bar line starts the part)
		}
		const closing = k + endingLength;
		if (closing < texts.length) starts.add(closing + 1);
	});
	return [...starts].sort((a, b) => a - b);
}

/** Each measure's length as first played (0 if it never is: nothing but a line break). */
function measureLengths(map: PartsMap): Map<number, number> {
	const lengths = new Map<number, number>();
	for (const bar of map.played) {
		if (!lengths.has(bar.measure)) lengths.set(bar.measure, bar.end - bar.start);
	}
	return lengths;
}

/** The written parts by bar lines, letters by their notes (A, B…, the same notes the same letter). */
export function heuristicParts(map: PartsMap): WrittenPart[] {
	const lengths = measureLengths(map);
	const count = map.bars.length + 1;
	const starts = boundaryMeasures(map.abc, map.bars).filter((m) => m < count);
	const length = (from: number, to: number) => {
		let sum = 0;
		for (let m = from; m < to; m++) sum += lengths.get(m) ?? 0;
		return sum;
	};
	// Fragments (a pickup, an empty measure) go with the part after them, or at the very end, before.
	const short = map.barSeconds * 0.5;
	const kept: number[] = [];
	for (let i = 0; i < starts.length; i++) {
		const from = starts[i];
		const to = starts[i + 1] ?? count;
		if (length(from, to) < short) {
			if (i + 1 < starts.length) {
				starts[i + 1] = from;
				continue;
			}
			if (kept.length > 0) continue;
		}
		kept.push(from);
	}
	const labels = new Map<string, string>();
	return kept.map((from, i) => {
		const to = kept[i + 1] ?? count;
		const notes: string[] = [];
		for (let m = from; m < to; m++) {
			if (lengths.has(m)) notes.push(clean(measureText(map, m)).replace(/\s+/g, ''));
		}
		const key = notes.join('|');
		if (!labels.has(key)) labels.set(key, partLetter(labels.size));
		const char = from > 0 ? map.bars[from - 1].endChar : 0;
		return { char, label: labels.get(key)! };
	});
}

/** A, B, … Z, then AA, AB… (no tune has that many, but no clash either). */
function partLetter(i: number): string {
	const letter = String.fromCharCode(65 + (i % 26));
	return i < 26 ? letter : partLetter(Math.floor(i / 26) - 1) + letter;
}

/**
 * Where each part starts every time it's played: at the start of the first measure played of the
 * tune, of each part, and of each time through one again (a measure no later in the text than the
 * one before: a repeat, even of a single bar). Marks at the same moment collapse into one.
 */
export function playedParts(map: PartsMap, written: readonly WrittenPart[]): PartMark[] {
	// The measure each written part starts in.
	const from = written.map((w) => measureOf(map.bars, w.char));
	const marks: PartMark[] = [];
	let lastPart = -2;
	let lastMeasure = -1;
	for (const played of map.played) {
		let part = -1;
		for (let i = 0; i < written.length && from[i] <= played.measure; i++) part = i;
		if (part !== lastPart || played.measure <= lastMeasure) {
			const prev = marks.at(-1);
			if (part >= 0 && !(prev && Math.abs(prev.time - played.start) < 1e-3)) {
				marks.push({ time: played.start, label: written[part].label });
			}
		}
		lastPart = part;
		lastMeasure = played.measure;
	}
	return marks;
}

/** Full bars' starts (pickups and other fragments under half a bar left out), numbered by part. */
export function barStarts(map: PartsMap, parts: readonly PartMark[]): BarStart[] {
	const out: BarStart[] = [];
	let p = -1;
	let bar = 0;
	for (const played of map.played) {
		while (p + 1 < parts.length && parts[p + 1].time <= played.start + 1e-3) {
			p++;
			bar = 0;
		}
		if (played.end - played.start < map.barSeconds * 0.5) continue;
		bar++;
		out.push({ time: played.start, bar, ...(p >= 0 ? { part: parts[p].label } : {}) });
	}
	return out;
}

/** The part and bar marks of a mapped tune; none if it can't be mapped (never throws). */
export function tuneMarks(map: PartsMap | undefined): TuneMarks | undefined {
	if (!map) return undefined;
	// Only estimated from the notes: the bars could be off, so mark none.
	if (!map.measured) return undefined;
	try {
		const fromFields = map.partFields.map((f) => ({ char: f.char, label: f.label }));
		const written = fromFields.length > 0 ? fromFields : heuristicParts(map);
		let parts = playedParts(map, written);
		if (new Set(parts.map((p) => p.label)).size < 2) parts = [];
		return { parts, bars: barStarts(map, parts) };
	} catch (e) {
		console.warn('Couldn’t find the tune’s parts', e);
		return undefined;
	}
}
