<!--
	The mini-player's seek bar (PLAN.md §6.6): a thin line along the panel's top edge, the full
	width of the screen, with a taller invisible hit area that reaches a little above the panel.
	Pressing jumps to the pointer; dragging then moves the playhead relatively, and the further the
	pointer rises above the bar the finer it goes (½×, ¼×, ⅛×; fineScrub.ts). A visually hidden
	range input carries the slider semantics and the keyboard: arrows 1 s (5 s with Shift), Page
	Up/Down 10 s, Home/End, and `[` / `]` to the previous / next part start. Times are whatever the
	player reports.

	A synthesized tune can pass its part starts (`parts`, dots on the bar) and bar starts (`bars`,
	faint ticks while scrubbing ¼× or finer). Dragging snaps to a part start within 8 px of pointer
	travel and, ¼× or finer, to a bar start within 5 px (fineScrub.ts): the unsnapped position keeps
	following the pointer, and only what's sought snaps. The ends of the bar (a trim's start and
	end) win over a mark just inside them, so they can always be reached.

	One pointer drags at a time. The thumb and `onscrub` (for a clock elsewhere) follow the drag
	at once, while the seeks it makes are coalesced (one a frame, or one per `seekInterval` ms) and
	the last is sought on release. Becoming disabled (another clip loading) drops the drag.
-->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { formatTime } from '#lib/audio/bounds.ts';
	import {
		SNAP_BAR_RATIO,
		SeekQueue,
		scrubBy,
		scrubStep,
		snapTime,
		timeAtX,
		type Snap
	} from './fineScrub.ts';
	import type { BarStart, PartMark } from './parts.ts';

	let {
		time,
		start = 0,
		end,
		disabled = false,
		label = 'Position',
		parts = [],
		bars = [],
		seekInterval = 0,
		onscrub,
		onseek
	}: {
		time: number;
		start?: number;
		end: number;
		disabled?: boolean;
		label?: string;
		/** Where each time through a part starts (tune time), for dots and snapping. */
		parts?: readonly PartMark[];
		/** Where each full bar starts, for snapping (and ticks) when scrubbing finely. */
		bars?: readonly BarStart[];
		/** The least time (ms) between a drag's seeks: for media that seeks slowly (YouTube). */
		seekInterval?: number;
		/** The time being dragged to while dragging, then undefined (for a clock to follow at once). */
		onscrub?: (time: number | undefined) => void;
		onseek: (time: number) => void;
	} = $props();

	let el = $state<HTMLElement>();
	let input = $state<HTMLInputElement>();
	let dragging = $state(false);
	let dragTime = $state(0);
	let step = $state(scrubStep(0));
	let pointerY = $state(0);
	let lastX = 0;
	let pointerId = -1;
	/** The drag's unsnapped place: it follows the pointer, and what's sought snaps from it. */
	let raw = 0;
	let snapped = $state<Snap>();
	const seeks = new SeekQueue((t) => onseek(t));
	$effect(() => {
		seeks.interval = seekInterval;
	});
	$effect(() => {
		onscrub?.(dragging ? dragTime : undefined);
	});
	// Another clip loading (or an error) ends a drag: its moves mustn't seek what comes next.
	$effect(() => {
		if (disabled) untrack(cancel);
	});
	onDestroy(() => {
		seeks.cancel();
		if (dragging) onscrub?.(undefined);
	});

	const max = $derived(Math.max(end, start + 0.1));
	const shown = $derived(Math.min(Math.max(dragging ? dragTime : time, start), max));
	const fraction = $derived((shown - start) / (max - start));
	const at = (t: number) => ((t - start) / (max - start)) * 100;

	// Only the marks within the bounds (a trimmed clip shows its own stretch).
	const within = (t: number) => t >= start - 1e-3 && t <= max + 1e-3;
	const partMarks = $derived(parts.filter((p) => within(p.time)));
	const barMarks = $derived(bars.filter((b) => within(b.time)));
	const partTimes = $derived(partMarks.map((p) => p.time));
	const barTimes = $derived(barMarks.map((b) => b.time));
	const fine = $derived(dragging && step.ratio <= SNAP_BAR_RATIO);

	/** What a snapped drag is on: "Part B", "B · bar 3" or "Bar 3". */
	const snapLabel = $derived.by(() => {
		if (snapped?.part !== undefined) return `Part ${partMarks[snapped.part]?.label}`;
		const bar = snapped?.bar !== undefined ? barMarks[snapped.bar] : undefined;
		if (!bar) return undefined;
		return bar.part ? `${bar.part} · bar ${bar.bar}` : `Bar ${bar.bar}`;
	});

	/** The bar's line (the panel's top edge) and width, in viewport px. */
	function geometry() {
		const track = el!.querySelector('.track')!.getBoundingClientRect();
		return { left: track.left, width: track.width, line: track.top + track.height / 2 };
	}

	const hint = $derived.by(() => {
		if (!dragging || !el) return undefined;
		const g = geometry();
		const x = g.left + fraction * g.width;
		return {
			left: Math.min(Math.max(x, 56), window.innerWidth - 56),
			top: Math.min(pointerY, g.line) - 56
		};
	});

	/**
	 * Seeks to where the raw drag position snaps at `ratio`, if that's somewhere new: the thumb at
	 * once, the media at the next chance (`jump`: right away).
	 */
	function seekRaw(ratio: number, width: number, jump = false) {
		const snap =
			width > 0
				? snapTime(raw, partTimes, barTimes, ratio, (max - start) / width, [start, max])
				: { time: raw };
		snapped = snap.part !== undefined || snap.bar !== undefined ? snap : undefined;
		const t = Math.min(Math.max(snap.time, start), max);
		if (!jump && t === dragTime) return;
		dragTime = t;
		if (jump) seeks.now(t);
		else seeks.request(t);
	}

	/** Ends a drag; `commit` seeks where it got to if that's still waiting. */
	function finish(commit: boolean) {
		const id = pointerId;
		pointerId = -1;
		dragging = false;
		snapped = undefined;
		if (commit) seeks.flush();
		else seeks.cancel();
		if (id !== -1 && el?.hasPointerCapture(id)) el.releasePointerCapture(id);
	}

	function cancel() {
		if (pointerId !== -1 || dragging) finish(false);
	}

	function down(e: PointerEvent) {
		// One pointer at a time: a second finger doesn't take over (or jump) the drag.
		if (disabled || !el || e.button !== 0 || pointerId !== -1) return;
		e.preventDefault();
		el.setPointerCapture(e.pointerId);
		pointerId = e.pointerId;
		input?.focus({ preventScroll: true });
		const g = geometry();
		dragging = true;
		step = scrubStep(0);
		pointerY = e.clientY;
		lastX = e.clientX;
		raw = timeAtX(e.clientX - g.left, g.width, start, max);
		seekRaw(step.ratio, g.width, true);
	}

	function move(e: PointerEvent) {
		if (!dragging || e.pointerId !== pointerId) return;
		if (disabled) return cancel();
		e.preventDefault();
		const g = geometry();
		step = scrubStep(g.line - e.clientY);
		pointerY = e.clientY;
		const dx = e.clientX - lastX;
		lastX = e.clientX;
		if (!(g.width > 0)) return;
		raw = scrubBy(raw, dx, step.ratio, (max - start) / g.width, start, max);
		// Also when only the ratio changed: a bar may snap, or stop snapping.
		seekRaw(step.ratio, g.width);
	}

	/** Release (or a cancelled pointer, or lost capture): seek where the drag got to. */
	function up(e: PointerEvent) {
		if (e.pointerId !== pointerId) return;
		finish(!disabled);
	}

	function key(e: KeyboardEvent) {
		const by = e.shiftKey ? 5 : 1;
		const delta: Record<string, number> = {
			ArrowLeft: -by,
			ArrowDown: -by,
			ArrowRight: by,
			ArrowUp: by,
			PageDown: -10,
			PageUp: 10
		};
		let t: number;
		if (e.key in delta) t = time + delta[e.key];
		else if (e.key === 'Home') t = start;
		else if (e.key === 'End') t = max;
		else if (e.key === '[' && partTimes.length > 0) {
			// Back to the start of the part playing, or the one before within its first second.
			t = partTimes.findLast((p) => p < time - 1) ?? start;
		} else if (e.key === ']' && partTimes.length > 0) {
			const next = partTimes.find((p) => p > time + 0.05);
			if (next === undefined) return;
			t = next;
		} else return;
		e.preventDefault();
		onseek(Math.min(Math.max(t, start), max));
	}
</script>

<!-- The pointer surface for the range input inside it, which is the slider for assistive tech. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="edge"
	class:dragging
	class:disabled
	bind:this={el}
	onpointerdown={down}
	onpointermove={move}
	onpointerup={up}
	onpointercancel={up}
	onlostpointercapture={up}
>
	<div class="track">
		<div class="fill" style:width="{fraction * 100}%"></div>
		<div class="thumb" style:left="{fraction * 100}%"></div>
	</div>
	{#if partMarks.length > 0 || fine}
		<div class="marks" aria-hidden="true">
			{#if fine}
				{#each barMarks as bar (bar.time)}
					<span class="tick" style:left="{at(bar.time)}%" data-testid="scrub-bar-tick"></span>
				{/each}
			{/if}
			{#each partMarks as part (part.time)}
				<span
					class="dot"
					class:first={at(part.time) < 1}
					class:snapped={snapped?.part !== undefined && partMarks[snapped.part] === part}
					style:left="{at(part.time)}%"
					data-testid="scrub-part"
					data-label={part.label}
					data-time={part.time.toFixed(2)}
					>{#if dragging}<span class="dot-label">{part.label}</span>{/if}</span
				>
			{/each}
		</div>
	{/if}
	<input
		bind:this={input}
		type="range"
		aria-label={label}
		aria-valuetext="{formatTime(shown)} of {formatTime(max)}"
		aria-keyshortcuts={partMarks.length > 0 ? '[ ]' : undefined}
		min={start}
		{max}
		step="0.1"
		value={shown}
		{disabled}
		oninput={(e) => onseek(Number(e.currentTarget.value))}
		onkeydown={key}
	/>
</div>
{#if hint}
	<div
		class="hint"
		style:left="{hint.left}px"
		style:top="{hint.top}px"
		aria-hidden="true"
		data-testid="scrub-hint"
	>
		{#if snapLabel}<span class="hint-snap" data-testid="scrub-snap">{snapLabel}</span>{/if}
		<span class="hint-time">{formatTime(shown, 1)}</span>
		<span class="hint-rate"
			>{#if step.label}{step.label} fine scrub{:else}↑ slide up for finer{/if}</span
		>
	</div>
{/if}

<style>
	/* The hit area: 14px above the panel's top edge, 12px into it. */
	.edge {
		position: absolute;
		z-index: 1;
		left: 0;
		right: 0;
		top: -14px;
		height: 26px;
		touch-action: none;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}

	.edge.disabled {
		cursor: default;
	}

	/* Drawn 6px tall and squashed to 3px at rest, so it thickens about the edge. */
	.track {
		position: absolute;
		left: 0;
		right: 0;
		top: 11px;
		height: 6px;
		background: var(--color-border);
		transform: scaleY(0.5);
		transition: transform 0.12s;
	}

	.fill {
		height: 100%;
		background: var(--color-accent);
	}

	.disabled .fill {
		background: var(--color-muted);
	}

	.thumb {
		position: absolute;
		top: 50%;
		width: 14px;
		height: 14px;
		border-radius: 50%;
		background: var(--color-accent);
		box-shadow: 0 0 0 2px var(--color-surface);
		/* Hidden at rest, when the track is squashed; shown with the full-height track. */
		transform: translate(-50%, -50%) scale(0);
		transition: transform 0.12s;
	}

	.dragging .track,
	.edge:has(input:focus-visible) .track {
		transform: none;
	}

	.dragging .thumb,
	.edge:has(input:focus-visible) .thumb {
		transform: translate(-50%, -50%) scale(1);
	}

	@media (hover: hover) {
		.edge:not(.disabled):hover .track {
			transform: none;
		}

		.edge:not(.disabled):hover .thumb {
			transform: translate(-50%, -50%) scale(1);
		}
	}

	.edge:has(input:focus-visible) .track {
		outline: 2px solid var(--color-accent);
		outline-offset: 3px;
	}

	/* Part starts and (scrubbing finely) bar starts, on the edge's line, drawn over the track. */
	.marks {
		position: absolute;
		left: 0;
		right: 0;
		top: 14px;
		height: 0;
		pointer-events: none;
	}

	.dot {
		position: absolute;
		top: 0;
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background: var(--color-text);
		box-shadow: 0 0 0 1px var(--color-surface);
		opacity: 0.45;
		transform: translate(-50%, -50%);
		transition:
			width 0.12s,
			height 0.12s,
			opacity 0.12s;
	}

	.dragging .dot,
	.edge:has(input:focus-visible) .dot {
		width: 7px;
		height: 7px;
		opacity: 0.8;
	}

	.dot.snapped {
		background: var(--color-accent);
		opacity: 1;
	}

	@media (hover: hover) {
		.edge:not(.disabled):hover .dot {
			width: 7px;
			height: 7px;
			opacity: 0.8;
		}
	}

	.dot-label {
		position: absolute;
		left: 50%;
		bottom: 8px;
		transform: translateX(-50%);
		font-size: 0.625rem;
		font-weight: 600;
		line-height: 1;
		color: var(--color-text);
	}

	/* A label at the very start would be cut in half by the screen's edge. */
	.first .dot-label {
		transform: translateX(1px);
	}

	.tick {
		position: absolute;
		top: 0;
		width: 1px;
		height: 10px;
		background: var(--color-text);
		opacity: 0.3;
		transform: translate(-50%, -50%);
	}

	/* Holds the slider semantics and the keyboard; drawn by the track instead. */
	input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		opacity: 0;
		pointer-events: none;
	}

	.hint {
		position: fixed;
		z-index: 50;
		transform: translateX(-50%);
		display: grid;
		justify-items: center;
		padding: var(--space-1) var(--space-2);
		border-radius: calc(var(--radius) * 0.75);
		background: var(--color-text);
		color: var(--color-bg);
		box-shadow: var(--shadow);
		pointer-events: none;
		white-space: nowrap;
		line-height: 1.25;
	}

	.hint-snap {
		font-size: 0.75rem;
		font-weight: 600;
	}

	.hint-time {
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}

	.hint-rate {
		font-size: 0.75rem;
		opacity: 0.8;
	}
</style>
