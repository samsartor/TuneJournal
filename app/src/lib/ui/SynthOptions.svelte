<!--
	The Feel view's playback settings (PLAN.md §6.6, §14 "Feel view"): instrument, times through the
	tune, chord accompaniment, and the feel macros (the lilt of each quaver pair or three, and
	accent and attack on the bar's main beats).
	Every movement is reported at once (`settled` false while a slider moves, true on release), so
	the piano roll follows the sliders live; the draft store re-renders once they settle.
-->
<script lang="ts">
	import { LILT_NOTCHES, formatLilt, liltNotch } from '#lib/domain/humanize.ts';
	import { INSTRUMENTS, INSTRUMENT_IDS, MAX_TIMES_THROUGH } from '#lib/domain/synth.ts';
	import type { PlaybackProfileSettings } from '#lib/domain/types.ts';

	let {
		settings,
		label,
		onchange
	}: {
		settings: PlaybackProfileSettings;
		/** The group's accessible name, e.g. "Reel profile". */
		label: string;
		onchange: (patch: Partial<PlaybackProfileSettings>, settled: boolean) => void;
	} = $props();

	const uid = $props.id();
	const times = Array.from({ length: MAX_TIMES_THROUGH }, (_, i) => i + 1);

	type Amount = 'lilt' | 'accent' | 'attack';
	const signed = (v: number) => (v > 0 ? `+${v}` : String(v));
	const AMOUNTS: {
		field: Amount;
		label: string;
		hint: string;
		text: (v: number) => string;
		/** The slider's position for a value, and back. */
		toSlider: (v: number) => number;
		fromSlider: (p: number) => number;
		min: number;
		max: number;
		step: number;
	}[] = [
		{
			field: 'lilt',
			label: 'Lilt',
			hint: 'The first quaver of each pair (or three) against the others: 1.5:1 makes it half as long again. Below Even, the reverse.',
			text: formatLilt,
			toSlider: liltNotch,
			fromSlider: (p) => LILT_NOTCHES[p] ?? 1,
			min: 0,
			max: LILT_NOTCHES.length - 1,
			step: 1
		},
		{
			field: 'accent',
			label: 'Accent',
			hint: 'The main beats louder (the downbeat most), the quavers between softer. Below 0, the reverse.',
			text: (v) => (v === 0 ? 'Off' : signed(v)),
			toSlider: (v) => v,
			fromSlider: (p) => p,
			min: -100,
			max: 100,
			step: 5
		},
		{
			field: 'attack',
			label: 'Attack',
			hint: 'The main beats start sharper (or softer, below 0), the downbeat most.',
			text: (v) => (v === 0 ? 'Off' : signed(v)),
			toSlider: (v) => v,
			fromSlider: (p) => p,
			min: -100,
			max: 100,
			step: 5
		}
	];
</script>

<div class="synth-options" role="group" aria-label={label}>
	<div class="field">
		<label for="{uid}-instrument">Instrument</label>
		<select
			id="{uid}-instrument"
			value={settings.instrument}
			onchange={(e) => onchange({ instrument: e.currentTarget.value }, true)}
		>
			{#each INSTRUMENT_IDS as id (id)}
				<option value={id}>{INSTRUMENTS[id].label}</option>
			{/each}
		</select>
	</div>
	<div class="field">
		<label for="{uid}-times">Times through</label>
		<select
			id="{uid}-times"
			value={String(settings.timesThrough)}
			onchange={(e) => onchange({ timesThrough: Number(e.currentTarget.value) }, true)}
		>
			{#each times as n (n)}
				<option value={String(n)}>{n}×</option>
			{/each}
		</select>
	</div>
	<label class="check">
		<input
			type="checkbox"
			checked={settings.chords}
			onchange={(e) => onchange({ chords: e.currentTarget.checked }, true)}
		/>
		Chord accompaniment
	</label>
	<div class="humanize" role="group" aria-labelledby="{uid}-humanize">
		<div class="humanize-head">
			<span class="label" id="{uid}-humanize">Feel</span>
		</div>
		<p class="muted hint">
			Accent and attack go on the downbeat and, a little less, the middle of the bar: quavers 1 and
			5 of a reel’s bar, 1 and 4 of a jig’s (in three, every beat). The steps below build on these.
		</p>
		{#each AMOUNTS as amount (amount.field)}
			{@const value = settings[amount.field]}
			<div class="amount">
				<div class="row">
					<label for="{uid}-{amount.field}">{amount.label}</label>
					<output for="{uid}-{amount.field}" class="muted">{amount.text(value)}</output>
				</div>
				<input
					id="{uid}-{amount.field}"
					type="range"
					min={amount.min}
					max={amount.max}
					step={amount.step}
					value={amount.toSlider(value)}
					aria-valuetext={amount.text(value)}
					aria-describedby="{uid}-{amount.field}-hint"
					oninput={(e) =>
						onchange({ [amount.field]: amount.fromSlider(Number(e.currentTarget.value)) }, false)}
					onchange={(e) =>
						onchange({ [amount.field]: amount.fromSlider(Number(e.currentTarget.value)) }, true)}
				/>
				<p class="hint muted" id="{uid}-{amount.field}-hint">{amount.hint}</p>
			</div>
		{/each}
	</div>
</div>

<style>
	.synth-options {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--space-2) var(--space-3);
	}

	.field {
		display: grid;
		gap: var(--space-1);
	}

	label {
		font-weight: 600;
		font-size: 0.875rem;
	}

	.humanize {
		flex: 1 1 100%;
		display: grid;
		gap: var(--space-1);
	}

	.humanize-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}

	.humanize-head .label {
		flex: 1;
		font-weight: 600;
		font-size: 0.875rem;
	}

	.humanize p {
		margin: 0;
	}

	.amount {
		display: grid;
	}

	.amount input {
		width: 100%;
	}

	.row {
		display: flex;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.hint {
		margin: 0;
		font-size: 0.8125rem;
	}

	.check {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		min-height: var(--touch);
		font-weight: 400;
	}
</style>
