<!--
	The Feel view's piano roll (PLAN.md §14 "Feel view"): one bar of quavers, each step drawn as a
	trapezoid in its column from its effective start to the end of its length, its height the
	effective gain, its leading edge steep or slanted by its attack (a sharper attack than the
	sample's own shows as a spike at the front). It always draws what plays, the macros' result with
	the manual deltas on top, so moving a slider moves the steps; the handles only ever change the
	manual deltas. Tap a step to select it; its handles are the left edge (start), right edge
	(length), top (gain) and top-left corner (attack), draggable with touch-sized hit areas and
	adjustable from the keyboard as sliders. The selected step's deltas are also shown as numbers.
-->
<script lang="ts">
	import {
		STEP_CONTROLS,
		type EffectiveStep,
		type Step,
		type StepControl,
		type StepField
	} from '#lib/domain/humanize.ts';

	let {
		steps,
		group,
		beat,
		selected,
		range,
		onselect,
		onedit
	}: {
		/** The bar's steps as they play (`composeSteps`). */
		steps: EffectiveStep[];
		group: number;
		/** Quavers per main beat (beat lines are drawn darker). */
		beat: number;
		selected: number;
		/** The start offsets step `i` can take with its neighbours where they are. */
		range: (i: number) => [number, number];
		onselect: (i: number) => void;
		/** A change to step `i`'s manual deltas; `settled` once a drag or edit is done. */
		onedit: (i: number, patch: Partial<Step>, settled: boolean) => void;
	} = $props();

	const uid = $props.id();
	const n = $derived(steps.length);
	/** 0…n: the bar's quaver lines (and, but for the last, its steps' numbers). */
	const lines = $derived(Array.from({ length: n + 1 }, (_, i) => i));

	// Geometry, in pixels. The bar spans quavers 0…n, with half a quaver either side for steps
	// moved early (the downbeat) or late (the last one, and the next bar's first, shown faintly).
	const HEIGHT = 190;
	const PAD_X = 14;
	const PAD_TOP = 30;
	const PAD_BOTTOM = 22;
	const MAX_GAIN = 2;
	/** How wide a fully soft attack's slope is (quavers) and how tall a full spike is (px). */
	const RISE = 0.45;
	const SPIKE = 24;
	/** Hit-area radius for handles: a comfortable fingertip. */
	const HIT = 22;

	let width = $state(320);
	const x = (q: number) => PAD_X + ((q + 0.5) / (n + 1)) * (width - 2 * PAD_X);
	const xq = (px: number) => ((px - PAD_X) / (width - 2 * PAD_X)) * (n + 1) - 0.5;
	const y = (g: number) => HEIGHT - PAD_BOTTOM - (g / MAX_GAIN) * (HEIGHT - PAD_TOP - PAD_BOTTOM);
	const yg = (py: number) =>
		((HEIGHT - PAD_BOTTOM - py) / (HEIGHT - PAD_TOP - PAD_BOTTOM)) * MAX_GAIN;
	const base = $derived(y(0));

	interface Shape {
		x0: number;
		x1: number;
		top: number;
		/** Where the slope of a soft attack reaches the top. */
		rise: number;
		/** How far a sharp attack's spike rises above the top. */
		spike: number;
		points: string;
	}

	function shape(s: EffectiveStep, offset = 0): Shape {
		const x0 = x(s.start + offset);
		const x1 = Math.max(x0 + 3, x(s.end + offset));
		const top = y(s.gain);
		const rise = s.attack < 0 ? Math.min((x1 - x0) * 0.9, x(RISE * (-s.attack / 100)) - x(0)) : 0;
		const spike = s.attack > 0 ? SPIKE * (s.attack / 100) : 0;
		const front =
			spike > 0 ? `${x0},${top - spike} ${Math.min(x1, x0 + 6)},${top}` : `${x0 + rise},${top}`;
		return {
			x0,
			x1,
			top,
			rise,
			spike,
			points: `${x0},${base} ${front} ${x1},${top} ${x1},${base}`
		};
	}

	const shapes = $derived(steps.map((s) => shape(s)));
	const ghost = $derived(steps.length ? shape(steps[0], n) : undefined);
	const sel = $derived(steps[selected]);
	const selShape = $derived(shapes[selected]);

	type Handle = 'start' | 'length' | 'gain' | 'attack';
	const CONTROL: Record<Handle, StepField> = {
		start: 'offset',
		length: 'length',
		gain: 'gain',
		attack: 'attack'
	};
	const LABEL: Record<Handle, string> = {
		start: 'start',
		length: 'length',
		gain: 'gain',
		attack: 'attack'
	};
	const control = (field: StepField) => STEP_CONTROLS.find((c) => c.field === field)!;
	const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

	/** Where each handle of the selected step sits. */
	const handles = $derived.by(() => {
		const s = selShape;
		if (!s) return [];
		const at: Record<Handle, [number, number]> = {
			start: [s.x0, base - 10],
			length: [s.x1, (s.top + base) / 2],
			gain: [(s.x0 + s.x1) / 2, s.top],
			attack: s.spike > 0 ? [s.x0, s.top - s.spike] : [s.x0 + s.rise, s.top]
		};
		return (Object.keys(at) as Handle[]).map((h) => ({ h, cx: at[h][0], cy: at[h][1] }));
	});

	/** A manual value, clamped to its control (and, for the start, to the neighbours). */
	function limit(i: number, field: StepField, v: number): number {
		const c = control(field);
		const [lo, hi] = field === 'offset' ? range(i) : [c.min, c.max];
		const k = 10 ** c.decimals;
		return Math.round(clamp(v, lo, hi) * k) / k || 0;
	}

	function edit(i: number, field: StepField, v: number, settled: boolean) {
		onedit(i, { [field]: limit(i, field, v) }, settled);
	}

	/** The manual value a handle dragged to (px, py) means for step `i`. */
	function dragValue(h: Handle, i: number, px: number, py: number): number {
		const s = steps[i];
		const sh = shapes[i];
		if (h === 'start') return xq(px) - s.liltStart;
		if (h === 'length') return (xq(px) - s.start) / (s.next - s.start);
		if (h === 'gain') return s.macro.gain > 1e-3 ? yg(py) / s.macro.gain : s.manual.gain;
		// Attack: right of the leading edge, a slope (soft); above the top, a spike (sharp).
		const riseMax = x(RISE) - x(0);
		const effective =
			px > sh.x0 + 4
				? -clamp((px - sh.x0) / riseMax, 0, 1) * 100
				: clamp((sh.top - py) / SPIKE, 0, 1) * 100;
		return effective - s.macro.attack;
	}

	let svg = $state<SVGSVGElement>();
	let drag = $state<{ h: Handle; i: number; pointer: number; last?: number }>();

	function point(e: PointerEvent): [number, number] {
		const r = svg!.getBoundingClientRect();
		return [e.clientX - r.left, e.clientY - r.top];
	}

	function grab(e: PointerEvent, h: Handle) {
		if (e.button !== 0) return;
		e.preventDefault();
		e.stopPropagation();
		svg?.setPointerCapture(e.pointerId);
		drag = { h, i: selected, pointer: e.pointerId };
		(e.currentTarget as SVGElement).focus?.();
	}

	function move(e: PointerEvent) {
		if (!drag || e.pointerId !== drag.pointer) return;
		const [px, py] = point(e);
		const v = dragValue(drag.h, drag.i, px, py);
		drag.last = v;
		edit(drag.i, CONTROL[drag.h], v, false);
	}

	function release(e: PointerEvent) {
		if (!drag || e.pointerId !== drag.pointer) return;
		const d = drag;
		drag = undefined;
		if (d.last !== undefined) edit(d.i, CONTROL[d.h], d.last, true);
	}

	/** A tap on the roll selects the step whose column (or shape) is there. */
	function pick(e: PointerEvent) {
		if (drag) return;
		const q = xq(point(e)[0]);
		let best = 0;
		for (let i = 1; i < n; i++)
			if (Math.abs(steps[i].start + 0.5 - q) < Math.abs(steps[best].start + 0.5 - q)) best = i;
		onselect(best);
	}

	function keyHandle(e: KeyboardEvent, h: Handle) {
		const c = control(CONTROL[h]);
		const sign =
			e.key === 'ArrowUp' || e.key === 'ArrowRight'
				? 1
				: e.key === 'ArrowDown' || e.key === 'ArrowLeft'
					? -1
					: 0;
		if (sign === 0) return;
		e.preventDefault();
		const v = sel.manual[c.field] + sign * c.step * (e.shiftKey ? 10 : 1);
		edit(selected, c.field, v, false);
	}

	const fmt = (c: StepControl, v: number) =>
		c.field === 'offset' || c.field === 'attack'
			? `${v > 0 ? '+' : ''}${v.toFixed(c.decimals)}`
			: `${v.toFixed(c.decimals)}×`;
</script>

<div class="roll" bind:clientWidth={width}>
	<svg
		bind:this={svg}
		width="100%"
		height={HEIGHT}
		role="group"
		aria-label="Steps of a bar"
		data-testid="feel-roll"
		onpointerdown={pick}
		onpointermove={move}
		onpointerup={release}
		onpointercancel={release}
	>
		<!-- Quaver columns, beat and bar lines; emphasized steps marked by their weight. -->
		{#each lines as q (q)}
			<line
				class="grid"
				class:group={q % group === 0}
				class:beat={q % beat === 0}
				class:bar={q === 0 || q === n}
				x1={x(q)}
				x2={x(q)}
				y1={PAD_TOP - 8}
				y2={base}
			/>
		{/each}
		<line class="axis" x1={x(-0.5)} x2={x(n + 0.5)} y1={y(1)} y2={y(1)} />
		{#each lines.slice(0, n) as i (i)}
			<text
				class="num"
				class:downbeat={steps[i]?.weight === 1}
				class:beat={(steps[i]?.weight ?? 0) > 0 && steps[i]?.weight !== 1}
				class:on={i === selected}
				x={x(i + 0.5)}
				y={HEIGHT - 6}>{i + 1}</text
			>
		{/each}
		{#if ghost}<polygon class="ghost" points={ghost.points} />{/if}
		{#each steps as s, i (i)}
			<polygon
				class="step"
				style:--emphasis={Math.max(0, s.weight)}
				class:selected={i === selected}
				points={shapes[i].points}
				data-testid="feel-step"
				data-start={s.start.toFixed(3)}
				data-end={s.end.toFixed(3)}
				data-gain={s.gain.toFixed(3)}
				data-attack={Math.round(s.attack)}
				data-weight={s.weight.toFixed(3)}
			/>
		{/each}
		{#if sel}
			{#each handles as { h, cx, cy } (h)}
				{@const c = control(CONTROL[h])}
				<g
					class="handle"
					class:active={drag?.h === h}
					role="slider"
					tabindex="0"
					aria-label="Step {selected + 1} {LABEL[h]}"
					aria-valuemin={c.min}
					aria-valuemax={c.max}
					aria-valuenow={sel.manual[c.field]}
					aria-valuetext={fmt(c, sel.manual[c.field])}
					data-handle={h}
					onpointerdown={(e) => grab(e, h)}
					onkeydown={(e) => keyHandle(e, h)}
					onkeyup={() => onedit(selected, {}, true)}
				>
					<circle class="hit" {cx} {cy} r={HIT} />
					<circle class="dot" {cx} {cy} r="6" />
				</g>
			{/each}
		{/if}
	</svg>
</div>

{#if sel}
	<div class="step-edit" role="group" aria-label="Step {selected + 1}">
		<div class="pick">
			<button
				type="button"
				class="icon-btn"
				aria-label="Previous step"
				onclick={() => onselect((selected + n - 1) % n)}>‹</button
			>
			<span class="which"
				>Step {selected + 1} of {n}{#if sel.weight === 1}&nbsp;· downbeat{:else if sel.weight > 0}&nbsp;·
					beat{/if}</span
			>
			<button
				type="button"
				class="icon-btn"
				aria-label="Next step"
				onclick={() => onselect((selected + 1) % n)}>›</button
			>
			<button
				type="button"
				class="btn-quiet clear"
				disabled={STEP_CONTROLS.every((c) => sel.manual[c.field] === c.neutral)}
				onclick={() =>
					onedit(
						selected,
						Object.fromEntries(STEP_CONTROLS.map((c) => [c.field, c.neutral])),
						true
					)}>Clear step</button
			>
		</div>
		<div class="fields">
			{#each STEP_CONTROLS as c (c.field)}
				<div class="field">
					<label for="{uid}-{c.field}">{c.label}</label>
					<input
						id="{uid}-{c.field}"
						type="number"
						inputmode="decimal"
						min={c.min}
						max={c.max}
						step={c.step}
						value={sel.manual[c.field]}
						oninput={(e) => {
							const v = Number(e.currentTarget.value);
							// Only values already in range while typing; the rest are clamped on change.
							if (e.currentTarget.value !== '' && v >= c.min && v <= c.max)
								edit(selected, c.field, v, false);
						}}
						onchange={(e) => edit(selected, c.field, Number(e.currentTarget.value), true)}
					/>
				</div>
			{/each}
		</div>
		<p class="muted small">
			Added to what the sliders give this step: start in quavers, length as a share of the time to
			the next step, gain ×, attack ±. It plays at {sel.start.toFixed(2)}, gain {sel.gain.toFixed(
				2
			)}×{#if sel.attack}, attack {sel.attack > 0 ? '+' : ''}{Math.round(sel.attack)}{/if}.
		</p>
	</div>
{/if}

<style>
	.roll {
		width: 100%;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
		overflow: hidden;
	}

	svg {
		display: block;
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
	}

	.grid {
		stroke: var(--color-border);
		stroke-width: 1;
	}

	/* The lilt's groups faintly, the main beats more. */
	.grid.group {
		stroke: var(--color-muted);
		stroke-opacity: 0.25;
	}

	.grid.beat {
		stroke: var(--color-muted);
		stroke-opacity: 0.55;
	}

	.grid.bar {
		stroke: var(--color-text);
		stroke-opacity: 0.6;
		stroke-width: 2;
	}

	.axis {
		stroke: var(--color-muted);
		stroke-dasharray: 3 4;
		stroke-opacity: 0.6;
	}

	.num {
		fill: var(--color-muted);
		font-size: 0.75rem;
		text-anchor: middle;
	}

	.num.downbeat {
		font-weight: 800;
		fill: var(--color-text);
	}

	.num.beat {
		font-weight: 600;
		fill: var(--color-text);
	}

	.num.on {
		fill: var(--color-accent);
	}

	/* Emphasized steps are filled more deeply: the downbeat most, the secondary beat less. */
	.step {
		fill: var(--color-accent);
		fill-opacity: calc(0.35 + 0.25 * var(--emphasis, 0));
		stroke: var(--color-accent);
		stroke-width: 1.5;
		stroke-linejoin: round;
	}

	.step.selected {
		fill-opacity: 0.8;
		stroke-width: 2.5;
	}

	.ghost {
		fill: none;
		stroke: var(--color-muted);
		stroke-dasharray: 3 3;
	}

	.handle {
		cursor: grab;
		outline: none;
	}

	.handle .hit {
		fill: transparent;
	}

	.handle .dot {
		fill: var(--color-surface);
		stroke: var(--color-accent);
		stroke-width: 2.5;
	}

	.handle:focus-visible .dot,
	.handle.active .dot {
		fill: var(--color-accent);
		stroke: var(--color-text);
	}

	.step-edit {
		display: grid;
		gap: var(--space-2);
	}

	.pick {
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}

	.which {
		min-width: 9rem;
		text-align: center;
		font-variant-numeric: tabular-nums;
	}

	.clear {
		margin-left: auto;
	}

	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(6rem, 1fr));
		gap: var(--space-2);
	}

	.field {
		display: grid;
		gap: var(--space-1);
	}

	.field label {
		font-weight: 600;
		font-size: 0.875rem;
	}

	.field input {
		width: 100%;
		font-variant-numeric: tabular-nums;
	}

	p {
		margin: 0;
	}

	.small {
		font-size: 0.8125rem;
	}
</style>
