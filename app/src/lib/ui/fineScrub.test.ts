import { describe, expect, it } from 'vitest';
import { nearestWithin, scrubBy, scrubStep, snapTime, timeAtX } from './fineScrub.ts';

describe('scrubStep', () => {
	it('is full speed on and near the bar, and below it', () => {
		expect(scrubStep(-20).ratio).toBe(1);
		expect(scrubStep(0).ratio).toBe(1);
		expect(scrubStep(47).ratio).toBe(1);
		expect(scrubStep(0).label).toBe('');
	});

	it('halves at each step further up', () => {
		expect(scrubStep(48)).toMatchObject({ ratio: 1 / 2, label: '½×' });
		expect(scrubStep(111).ratio).toBe(1 / 2);
		expect(scrubStep(112)).toMatchObject({ ratio: 1 / 4, label: '¼×' });
		expect(scrubStep(176)).toMatchObject({ ratio: 1 / 8, label: '⅛×' });
		expect(scrubStep(5000).ratio).toBe(1 / 8);
	});
});

describe('timeAtX', () => {
	it('maps the bar onto the bounds, clamped', () => {
		expect(timeAtX(0, 200, 10, 30)).toBe(10);
		expect(timeAtX(100, 200, 10, 30)).toBe(20);
		expect(timeAtX(200, 200, 10, 30)).toBe(30);
		expect(timeAtX(-50, 200, 10, 30)).toBe(10);
		expect(timeAtX(500, 200, 10, 30)).toBe(30);
	});

	it('is the start on a bar with no width', () => {
		expect(timeAtX(10, 0, 5, 9)).toBe(5);
	});
});

describe('scrubBy', () => {
	it('moves by pixels × ratio × seconds per pixel', () => {
		expect(scrubBy(10, 20, 1, 0.1, 0, 60)).toBeCloseTo(12);
		expect(scrubBy(10, 20, 1 / 4, 0.1, 0, 60)).toBeCloseTo(10.5);
		expect(scrubBy(10, -40, 1 / 8, 0.1, 0, 60)).toBeCloseTo(9.5);
	});

	it('stays within the bounds', () => {
		expect(scrubBy(1, -100, 1, 0.1, 0, 60)).toBe(0);
		expect(scrubBy(59, 100, 1, 0.1, 0, 60)).toBe(60);
	});

	it('is relative, so changing the ratio mid-drag continues from where it is', () => {
		let t = 30;
		t = scrubBy(t, 10, 1, 0.1, 0, 60); // 31
		t = scrubBy(t, 10, 1 / 8, 0.1, 0, 60); // 31.125
		t = scrubBy(t, -10, 1, 0.1, 0, 60); // 30.125
		expect(t).toBeCloseTo(30.125);
	});
});

describe('snapTime', () => {
	const parts = [0, 10, 20];
	const bars = [0, 1, 2, 10, 11, 12, 20];
	// 0.1 s a pixel at full speed: a part pulls in within 0.8 s, a bar (¼× or finer) 5 px.
	it('snaps to a part start within 8 px, at any ratio', () => {
		expect(snapTime(10.7, parts, bars, 1, 0.1)).toEqual({ time: 10, part: 1 });
		expect(snapTime(10.9, parts, bars, 1, 0.1)).toEqual({ time: 10.9 });
		// At ½× a pixel moves half as far, so does the reach.
		expect(snapTime(10.35, parts, bars, 1 / 2, 0.1)).toEqual({ time: 10, part: 1 });
		expect(snapTime(10.45, parts, bars, 1 / 2, 0.1)).toEqual({ time: 10.45 });
	});

	it('snaps to bar starts only when fine', () => {
		expect(snapTime(11.05, parts, bars, 1 / 2, 0.1)).toEqual({ time: 11.05 });
		expect(snapTime(11.1, parts, bars, 1 / 4, 0.1)).toEqual({ time: 11, bar: 4 });
		expect(snapTime(11.2, parts, bars, 1 / 4, 0.1)).toEqual({ time: 11.2 });
		// A part wins over a bar at the same place.
		expect(snapTime(10.1, parts, bars, 1 / 8, 0.1)).toEqual({ time: 10, part: 1 });
	});

	it('picks the nearest of several', () => {
		expect(nearestWithin([1, 2, 3], 2.4, 1)).toBe(1);
		expect(nearestWithin([1, 2, 3], 2.6, 1)).toBe(2);
		expect(nearestWithin([], 2, 1)).toBe(-1);
	});
});
