<!--
	The mini-player's seek bar (PLAN.md §6.6): a thin line along the panel's top edge, the full
	width of the screen, with a taller invisible hit area that reaches a little above the panel.
	Pressing jumps to the pointer; dragging then moves the playhead relatively, and the further the
	pointer rises above the bar the finer it goes (½×, ¼×, ⅛×; fineScrub.ts). A visually hidden
	range input carries the slider semantics and the keyboard: arrows 1 s (5 s with Shift), Page
	Up/Down 10 s, Home/End. Times are whatever the player reports.
-->
<script lang="ts">
	import { formatTime } from '#lib/audio/bounds.ts';
	import { scrubBy, scrubStep, timeAtX } from './fineScrub.ts';

	let {
		time,
		start = 0,
		end,
		disabled = false,
		label = 'Position',
		onseek
	}: {
		time: number;
		start?: number;
		end: number;
		disabled?: boolean;
		label?: string;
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

	const max = $derived(Math.max(end, start + 0.1));
	const shown = $derived(Math.min(Math.max(dragging ? dragTime : time, start), max));
	const fraction = $derived((shown - start) / (max - start));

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

	function seekTo(t: number) {
		dragTime = Math.min(Math.max(t, start), max);
		onseek(dragTime);
	}

	function down(e: PointerEvent) {
		if (disabled || !el || e.button !== 0) return;
		e.preventDefault();
		el.setPointerCapture(e.pointerId);
		pointerId = e.pointerId;
		input?.focus({ preventScroll: true });
		const g = geometry();
		dragging = true;
		step = scrubStep(0);
		pointerY = e.clientY;
		lastX = e.clientX;
		seekTo(timeAtX(e.clientX - g.left, g.width, start, max));
	}

	function move(e: PointerEvent) {
		if (!dragging || e.pointerId !== pointerId) return;
		e.preventDefault();
		const g = geometry();
		step = scrubStep(g.line - e.clientY);
		pointerY = e.clientY;
		const dx = e.clientX - lastX;
		lastX = e.clientX;
		if (dx === 0 || !(g.width > 0)) return;
		const next = scrubBy(dragTime, dx, step.ratio, (max - start) / g.width, start, max);
		if (next !== dragTime) seekTo(next);
	}

	function up(e: PointerEvent) {
		if (e.pointerId !== pointerId) return;
		dragging = false;
		pointerId = -1;
		if (el?.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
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
		else return;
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
	<input
		bind:this={input}
		type="range"
		aria-label={label}
		aria-valuetext="{formatTime(shown)} of {formatTime(max)}"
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

	.hint-time {
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}

	.hint-rate {
		font-size: 0.75rem;
		opacity: 0.8;
	}
</style>
