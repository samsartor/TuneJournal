<!--
	The Feel view (PLAN.md §6.6, §14 "Feel view"): how a synthesized tune is played, for
	experimenting by ear. Playback settings, the lilt/accent/attack macros, and a piano roll of one
	bar's quavers whose steps can each be moved, lengthened, made louder or sharper on top of what
	the macros give them. Opened from the player it edits a temporary draft for the playing piece
	("Save to…" keeps it in a profile); opened from Settings it edits one profile (Save / Cancel).
	A full-screen sheet on mobile, a dialog on desktop. Mounted by the root layout while open.
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { player } from '#lib/audio/player.svelte.ts';
	import { untitled } from '#lib/domain/format.ts';
	import {
		composeSteps,
		isRemapped,
		meterGrid,
		offsetRange,
		stepCount,
		withStep,
		type Meter,
		type Step
	} from '#lib/domain/humanize.ts';
	import {
		DEFAULT_PROFILE_LABEL,
		parseMeter,
		playbackOf,
		profileFor,
		profileMeter,
		sortedProfiles,
		stepsMeter
	} from '#lib/domain/playback.ts';
	import { tuneType } from '#lib/domain/synth.ts';
	import type { PlaybackProfileSettings } from '#lib/domain/types.ts';
	import { feel } from '#lib/store/feel.svelte.ts';
	import { library } from '#lib/store/library.svelte.ts';
	import { theSession } from '#lib/store/thesession.svelte.ts';
	import FeelRoll from './FeelRoll.svelte';
	import SynthOptions from './SynthOptions.svelte';
	import TagInput from './TagInput.svelte';
	import { ui } from './state.svelte.ts';

	const uid = $props.id();
	let dialog: HTMLDialogElement;

	const d = $derived(feel.view);
	const settings = $derived(d?.settings);
	const piece = $derived(d?.pieceId ? library.doc?.pieces[d.pieceId] : undefined);
	const pieceTitle = $derived(piece ? (piece.title ?? untitled(piece.kind)) : undefined);
	const dirty = $derived(feel.isDirty(d));
	const playing = $derived(!!piece && player.current?.pieceId === piece.id);

	// The bar the roll draws: the playing tune's meter (its thesession type's, as rendered), else
	// the profile's (its steps', its tag's tune type, or 4/4).
	const meter = $derived.by((): Meter | undefined => {
		if (!d || !settings) return undefined;
		const tuneId = piece?.external?.thesession?.tuneId;
		const type = tuneId === undefined ? undefined : theSession.tunes.get(tuneId)?.type;
		if (type) return parseMeter(tuneType(type).meter);
		return profileMeter(d.key, settings);
	});
	const meterText = (m: Meter) => `${m.num}/${m.den}`;
	const grid = $derived(meterGrid(meter));
	const n = $derived(grid ? stepCount(grid) : 0);
	const group = $derived((grid?.group ?? 2) as 2 | 3);
	const steps = $derived(settings && grid ? composeSteps(settings, group, n, grid.beat) : []);
	const madeFor = $derived(
		settings?.steps && grid && isRemapped(settings.steps, group, n)
			? meterText(stepsMeter(settings.steps))
			: undefined
	);
	let selected = $state(0);
	$effect(() => {
		if (selected >= n && n > 0) selected = 0;
	});

	// What plays follows the draft: re-render the loaded tune when the applied settings change
	// (the player bar does the same, but it isn't there in Shuffle).
	$effect(() => {
		void feel.draft?.applied;
		void feel.editing?.applied;
		untrack(() => player.refreshSynth());
	});

	onMount(() => {
		dialog.showModal();
	});

	function change(patch: Partial<PlaybackProfileSettings>, settled: boolean) {
		feel.edit(patch, { settled });
	}

	function editStep(i: number, patch: Partial<Step>, settled: boolean) {
		if (!settings || !grid) return;
		const next = withStep(settings, group, n, i, patch);
		feel.edit({ steps: next.steps }, { settled });
	}

	let saving = $state(false);
	const profiles = $derived(library.doc ? sortedProfiles(playbackOf(library.doc)) : []);

	function saveTo(tag: string | undefined) {
		const label = feel.saveTo(tag);
		if (label === undefined) return;
		saving = false;
		const doc = library.doc;
		const now = doc && piece ? profileFor(doc, piece) : undefined;
		ui.showToast(
			now && now.label !== label
				? `Saved to ${label}. This tune plays with ${now.label}, which comes first.`
				: `Saved to ${label}`
		);
	}
</script>

<dialog
	bind:this={dialog}
	class="feel"
	onclose={() => feel.close()}
	aria-labelledby="{uid}-heading"
	data-testid="feel-view"
>
	{#if d && settings}
		<div class="sheet">
			<header>
				<div class="title">
					<h2 id="{uid}-heading">
						{d.mode === 'profile' ? `${d.label} profile` : 'Feel'}
					</h2>
					<p class="source muted" data-testid="feel-source">
						<span
							>{d.mode === 'piece'
								? `From ${d.label}`
								: pieceTitle
									? `Playing ${pieceTitle}`
									: 'Nothing playing'}</span
						>
						{#if dirty}<span class="chip edited">edited</span>{/if}
					</p>
				</div>
				{#if playing}
					<button
						type="button"
						class="icon-btn play"
						aria-label={player.playing ? 'Pause' : 'Play'}
						disabled={player.loading}
						onclick={() => player.toggle()}>{player.playing ? '❚❚' : '▶'}</button
					>
				{/if}
				{#if d.mode === 'piece'}
					<button type="button" onclick={() => dialog.close()}>Done</button>
				{:else}
					<button
						type="button"
						class="icon-btn"
						aria-label="Close without saving"
						onclick={() => dialog.close()}>×</button
					>
				{/if}
			</header>

			{#if d.mode === 'piece' && pieceTitle}
				<p class="muted small">
					Changes play at once on “{pieceTitle}”, and last until another tune is played. Save them
					to keep them.
				</p>
			{/if}

			<div class="actions">
				<button type="button" class="btn-quiet" disabled={!dirty} onclick={() => feel.reset()}
					>Reset</button
				>
				<button
					type="button"
					class="btn-quiet"
					disabled={settings.lilt === 1 &&
						settings.accent === 0 &&
						settings.attack === 0 &&
						!settings.steps}
					onclick={() => feel.asWritten()}>As written</button
				>
			</div>

			<SynthOptions label="Playback settings" {settings} onchange={change} />

			<section class="steps" aria-labelledby="{uid}-steps">
				<div class="steps-head">
					<h3 id="{uid}-steps">Steps</h3>
					{#if meter}<span class="muted small" data-testid="feel-meter"
							>{meterText(meter)}{#if madeFor}&nbsp;· Made for {madeFor}{/if}</span
						>{/if}
				</div>
				{#if grid}
					<FeelRoll
						{steps}
						group={grid.group}
						beat={grid.beat}
						{selected}
						range={(i) => offsetRange(settings, group, n, i)}
						onselect={(i) => (selected = i)}
						onedit={editStep}
					/>
				{:else}
					<p class="muted" data-testid="feel-unsupported">
						Steps can’t be edited in {meter ? meterText(meter) : 'this meter'}: only meters in
						quavers grouped in twos or threes are humanized. The settings above still apply.
					</p>
				{/if}
			</section>

			<footer>
				{#if d.mode === 'profile'}
					<button type="button" class="btn-quiet" onclick={() => dialog.close()}>Cancel</button>
					<button type="button" onclick={() => feel.saveProfile()}>Save</button>
				{:else if saving}
					<div class="save" role="group" aria-label="Save to a profile">
						<TagInput
							id="{uid}-save"
							label="Save to a tag’s profile"
							placeholder="Tag…"
							tags={[]}
							chips={false}
							suggestions={library.index?.tags ?? []}
							onadd={saveTo}
							onremove={() => {}}
						/>
						<div class="quick">
							{#each profiles as p (p.key)}
								<button type="button" class="btn-quiet" onclick={() => saveTo(p.label)}
									>{p.label}</button
								>
							{/each}
							<button type="button" class="btn-quiet" onclick={() => saveTo(undefined)}
								>{DEFAULT_PROFILE_LABEL}</button
							>
							<button type="button" class="btn-quiet" onclick={() => (saving = false)}
								>Cancel</button
							>
						</div>
					</div>
				{:else}
					<button type="button" onclick={() => (saving = true)}>Save to…</button>
				{/if}
			</footer>
		</div>
	{/if}
</dialog>

<style>
	dialog {
		width: 100%;
		max-width: 100%;
		height: 100dvh;
		max-height: 100dvh;
		margin: 0;
		padding: 0;
		border: none;
		background: var(--color-bg);
		color: var(--color-text);
	}

	dialog::backdrop {
		background: rgb(0 0 0 / 0.4);
	}

	.sheet {
		display: grid;
		gap: var(--space-3);
		padding: var(--space-3);
		padding-bottom: calc(var(--space-4) + env(safe-area-inset-bottom));
	}

	header {
		position: sticky;
		top: 0;
		z-index: 2;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: calc(-1 * var(--space-3)) calc(-1 * var(--space-3)) 0;
		padding: var(--space-2) var(--space-3);
		background: var(--color-bg);
		border-bottom: 1px solid var(--color-border);
	}

	.title {
		flex: 1;
		min-width: 0;
	}

	h2 {
		margin: 0;
		font-size: 1.125rem;
	}

	h3 {
		margin: 0;
		font-size: 1rem;
	}

	p {
		margin: 0;
	}

	.source {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1);
		font-size: 0.875rem;
	}

	.edited {
		font-size: 0.75rem;
	}

	.play {
		color: var(--color-accent);
	}

	.small {
		font-size: 0.875rem;
	}

	.actions,
	footer,
	.quick {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	footer {
		justify-content: flex-end;
	}

	.save {
		flex: 1;
		display: grid;
		gap: var(--space-2);
	}

	.steps {
		display: grid;
		gap: var(--space-2);
	}

	.steps-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-2);
	}

	/* Desktop: a dialog rather than a sheet. */
	@media (min-width: 52rem) {
		dialog {
			width: min(52rem, calc(100% - 2 * var(--space-4)));
			height: auto;
			max-height: calc(100dvh - 2 * var(--space-4));
			margin: auto;
			border: 1px solid var(--color-border);
			border-radius: var(--radius);
			box-shadow: var(--shadow);
		}
	}
</style>
