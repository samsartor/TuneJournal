import abcjs from 'abcjs';
import { describe, expect, it } from 'vitest';
import { buildTuneAbc, secondsPerWhole } from '#lib/domain/synth.ts';
import tune from '#lib/integrations/fixtures/tune-1.json';
import { scoreMap } from './follow.ts';
import { boundaryMeasures, tuneMarks } from './parts.ts';

/** A thesession-style body as the player renders it (reel: 1.2 s a bar, jig: 60/55 s). */
const marks = (body: string, type = 'reel', times = 1) => {
	const t = buildTuneAbc({ abc: body, key: 'D', type }, times);
	return tuneMarks(scoreMap(abcjs, t.abc, secondsPerWhole(t.tempo)));
};
/** The part marks as `label@seconds`. */
const parts = (body: string, type?: string, times?: number) =>
	marks(body, type, times)!.parts.map((p) => `${p.label}@${+p.time.toFixed(2)}`);

const A = 'ABcd efga|bagf edcB|ABcd efga|bagf e4';
const B = 'fefg a2ag|fedc BAGF|fefg a2ag|E2F2 G4';

describe('part marks', () => {
	it('finds two repeated parts, each time through', () => {
		expect(parts(`|:${A}:||:${B}:|`)).toEqual(['A@0', 'A@4.8', 'B@9.6', 'B@14.4']);
	});

	it('takes `::` as the end of one part and the start of the next', () => {
		expect(parts(`|:${A}::${B}:|`)).toEqual(['A@0', 'A@4.8', 'B@9.6', 'B@14.4']);
	});

	it('starts the next part after the last ending, as long as the first', () => {
		// The B part follows the 2nd ending with a plain bar line, on a new line.
		expect(parts('|:ABcd efga|bagf edcB|1ABcd efga|bagf e4:|2ABcd efgf|e4 e4|!' + `${B}|`)).toEqual(
			['A@0', 'A@4.8', 'B@9.6']
		);
		expect(
			parts(
				'|:ABcd efga|bagf edcB|1 ABcd efga:|2 bagf e4||:fefg a2ag|fedc BAGF|1 fefg a2ag:|2 E2F2 G4|]'
			)
		).toEqual(['A@0', 'A@3.6', 'B@7.2', 'B@10.8']);
	});

	it('closes unequal endings at the section bar line after them', () => {
		// A one-bar 2nd ending closed by `||`: B starts there, with no part invented a bar later.
		expect(parts('|:D8|E8|1F8|G8:|2A8||B8|c8|d8|]')).toEqual(['A@0', 'A@4.8', 'B@8.4']);
	});

	it('starts a part where its first measure starts, on a rest if it opens with one', () => {
		expect(parts('|:D8|E8:||:z2F6|G8:|')).toEqual(['A@0', 'A@2.4', 'B@4.8', 'B@7.2']);
	});

	it('marks the repeat of a one-note bar', () => {
		expect(parts('|:D8:||:E8:|')).toEqual(['A@0', 'A@1.2', 'B@2.4', 'B@3.6']);
	});

	it('keeps a pickup with the part it leads into', () => {
		// A jig (60/55 s a bar) with a quaver pickup before the A part's repeat and endings.
		const jig =
			'D|:GAB dBG|c2A BGE|DGG GFG|A3 ABc|!GAB dBG|c2A BGE|DGG GFG|1A3 G2D:|2A3 G2B||!' +
			'|:d2B dBG|e2c BAG|d2B dBG|A3 ABc|!d2B dBG|e2c BAG|DGG GFG|1A3 G2B:|2A3 G2||';
		expect(parts(jig, 'jig')).toEqual(['A@0', 'A@8.91', 'B@17.64', 'B@26.36']);
	});

	it('marks every time through, the same parts with the same letters', () => {
		// Cooley's: a crotchet pickup into each part, inside its repeat.
		expect(parts(tune.settings[0].abc, 'reel', 2)).toEqual([
			'A@0',
			'A@9.6',
			'B@19.2',
			'B@28.8',
			'A@38.4',
			'A@48',
			'B@57.6',
			'B@67.2'
		]);
	});

	it('uses the body’s P: fields, inline ones included', () => {
		expect(parts(`P:A\n|:${A}:|\nP:B\n|:${B}:|`)).toEqual(['A@0', 'A@4.8', 'B@9.6', 'B@14.4']);
		expect(parts(`[P:A]${A}|[P:B]${B}|[P:A]${A}|]`)).toEqual(['A@0', 'B@4.8', 'A@9.6']);
		// One part named is no parts to jump between.
		expect(parts(`P:A\n|:${A}:|`)).toEqual([]);
	});

	it('finds none in a tune with plain bar lines only, or one part repeated', () => {
		expect(parts(`${A}|${B}|`)).toEqual([]);
		expect(parts(`|:${A}:|`)).toEqual([]);
	});

	it('gives nothing for a tune it can’t map', () => {
		expect(tuneMarks(undefined)).toBeUndefined();
		const t = buildTuneAbc({ abc: '', key: 'D', type: 'reel' });
		expect(tuneMarks(scoreMap(abcjs, t.abc, 1.2))).toBeUndefined();
	});
});

describe('bar marks', () => {
	it('numbers full bars within each time through a part, skipping pickups', () => {
		const { bars } = marks(tune.settings[0].abc)!;
		expect(bars.slice(0, 2)).toEqual([
			{ time: 0.3, bar: 1, part: 'A' },
			{ time: expect.closeTo(1.5), bar: 2, part: 'A' }
		]);
		// The repeat starts again at bar 1, after its pickup.
		expect(bars[8]).toEqual({ time: expect.closeTo(9.9), bar: 1, part: 'A' });
		// Each part twice, 8 bars each.
		expect(bars).toHaveLength(32);
		expect(bars.filter((b) => b.part === 'B')).toHaveLength(16);
	});

	it('counts bars that start with a rest, or are all rest', () => {
		const { bars } = marks('|:D8|z8|E8:||:z2F6|G8:|')!;
		expect(bars.map((b) => `${b.part}${b.bar}@${+b.time.toFixed(2)}`)).toEqual([
			'A1@0',
			'A2@1.2',
			'A3@2.4',
			'A1@3.6',
			'A2@4.8',
			'A3@6',
			'B1@7.2',
			'B2@8.4',
			'B1@9.6',
			'B2@10.8'
		]);
	});

	it('marks nothing when the played bars couldn’t be matched to the written ones', () => {
		const t = buildTuneAbc({ abc: `|:${A}:||:${B}:|`, key: 'D', type: 'reel' }, 1);
		const map = scoreMap(abcjs, t.abc, secondsPerWhole(t.tempo))!;
		expect(tuneMarks(map)).toBeDefined();
		expect(tuneMarks({ ...map, measured: false })).toBeUndefined();
	});

	it('numbers through the tune without parts', () => {
		const { parts, bars } = marks(`${A}|${B}|`)!;
		expect(parts).toEqual([]);
		expect(bars.map((b) => b.bar)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
		expect(bars[0].part).toBeUndefined();
	});
});

describe('boundaryMeasures', () => {
	const bars = (abc: string) =>
		[...abc.matchAll(/[|:[\]]+\d*/g)].map((m) => ({
			startChar: m.index,
			endChar: m.index + m[0].length
		}));
	it('starts a part after repeat and section bar lines, not after a repeat into an ending', () => {
		const abc = 'a|b:|c||d|1e:|2f|g|h|]';
		// Bar lines 0–7: | :| || |1 :|2 | | |] → after :| and ||, after the 2nd ending (f, as long
		// as the 1st), after |].
		expect(boundaryMeasures(abc, bars(abc))).toEqual([0, 2, 3, 6, 8]);
	});

	it('takes a section bar line closing a 2nd ending over the 1st ending’s length', () => {
		// Bar lines 0–8: |: | |1 | :|2 || | | |] → the 2nd ending (one bar) is closed by `||`.
		const shorter = '|:D|E|1F|G:|2A||B|c|d|]';
		expect(boundaryMeasures(shorter, bars(shorter))).toEqual([0, 1, 6, 9]);
		// Bar lines 0–6: |: |1 :|2 | || | |] → a 2nd ending of two bars after a 1st of one.
		const longer = '|:D|1E:|2F|G||A|B|]';
		expect(boundaryMeasures(longer, bars(longer))).toEqual([0, 1, 5, 7]);
	});
});
