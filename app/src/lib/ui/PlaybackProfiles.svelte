<!--
	Settings → Synthesized playback (PLAN.md §6.6, §14 "Tag playback profiles", "Feel view"): the
	playback profiles, one per tag, listed in priority order, with ‹ › to reorder, × to remove (with
	Undo), and an add-a-tag search like a piece's tags. A tune plays with the first profile in this
	order whose tag it has (a Part also has its Tune's tags); anything else uses Default, which is
	always last and can't be removed. Edit opens the Feel view on that profile (Save / Cancel).
	Synced, like the rest of the library.
-->
<script lang="ts">
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { player } from '#lib/audio/player.svelte.ts';
	import { formatLilt } from '#lib/domain/humanize.ts';
	import {
		DEFAULT_PROFILE_LABEL,
		addProfile,
		defaultProfile,
		moveProfile,
		playbackOf,
		removeProfile,
		restoreProfile,
		sortedProfiles,
		type ProfileEntry
	} from '#lib/domain/playback.ts';
	import { tagKey } from '#lib/domain/ops.ts';
	import { INSTRUMENTS, isInstrument } from '#lib/domain/synth.ts';
	import { feel } from '#lib/store/feel.svelte.ts';
	import { library } from '#lib/store/library.svelte.ts';
	import TagInput from './TagInput.svelte';
	import { ui } from './state.svelte.ts';

	let {
		initial
	}: {
		/** A profile to open for editing at once (its tag key, or "default"), e.g. from a recording. */
		initial?: string;
	} = $props();

	const doc = $derived(library.doc);
	const profiles = $derived(doc ? sortedProfiles(playbackOf(doc)) : []);
	const fallback = $derived(doc ? defaultProfile(playbackOf(doc)) : undefined);

	/** Opens the Feel view on a profile; it plays on the loaded synth tune, if there is one. */
	function edit(key: string | undefined) {
		const playing = player.kind === 'synth' ? player.current?.pieceId : undefined;
		feel.openForProfile(key, playing);
	}

	// The recording dialog's "Playback: Reel profile" link lands here with ?profile=reel: open
	// it once, and take it out of the URL so a reload doesn't open it again.
	let opened = false;
	$effect(() => {
		if (opened || initial === undefined || !doc) return;
		opened = true;
		const key = tagKey(initial);
		edit(key === tagKey(DEFAULT_PROFILE_LABEL) ? undefined : key);
		const url = new URL(page.url.href);
		url.searchParams.delete('profile');
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- this page, minus a query
		replaceState(url, page.state);
	});

	function add(tag: string) {
		library.change((d) => addProfile(d, tag));
	}

	function remove(key: string) {
		const removed = library.change((d) => removeProfile(d, key));
		if (!removed) return;
		ui.showToast(`Removed the ${removed.tag} profile`, {
			label: 'Undo',
			run: () => library.change((d) => restoreProfile(d, key, removed))
		});
	}

	function move(key: string, delta: number) {
		library.change((d) => void moveProfile(d, key, delta));
	}

	const signed = (v: number) => (v > 0 ? `+${v}` : String(v));

	/** A one-line summary of a profile's settings. */
	function summary(p: ProfileEntry): string {
		const s = p.settings;
		const instrument = isInstrument(s.instrument) ? INSTRUMENTS[s.instrument].label : s.instrument;
		const parts = [instrument, `${s.timesThrough}×`];
		if (s.chords) parts.push('chords');
		if (s.lilt === 1 && s.accent === 0 && s.attack === 0 && !s.steps) parts.push('as written');
		else {
			parts.push(`lilt ${formatLilt(s.lilt)}`);
			if (s.accent) parts.push(`accent ${signed(s.accent)}`);
			if (s.attack) parts.push(`attack ${signed(s.attack)}`);
			if (s.steps) parts.push('steps edited');
		}
		return parts.join(' · ');
	}
</script>

{#snippet row(p: ProfileEntry, i: number)}
	<li class="profile" aria-label="{p.label} profile" data-testid="profile">
		<div class="name">
			<span class="label">{p.label}</span>
			<span class="muted summary">{summary(p)}</span>
		</div>
		<div class="buttons">
			{#if p.key !== undefined}
				{@const key = p.key}
				<button
					type="button"
					class="icon-btn"
					aria-label="Move {p.label} earlier"
					title="Earlier"
					disabled={i === 0}
					onclick={() => move(key, -1)}>‹</button
				>
				<button
					type="button"
					class="icon-btn"
					aria-label="Move {p.label} later"
					title="Later"
					disabled={i === profiles.length - 1}
					onclick={() => move(key, 1)}>›</button
				>
			{/if}
			<button
				type="button"
				class="btn-quiet"
				aria-label="Edit {p.label}"
				onclick={() => edit(p.key)}>Edit</button
			>
			{#if p.key !== undefined}
				{@const key = p.key}
				<button
					type="button"
					class="icon-btn"
					aria-label="Remove {p.label}"
					title="Remove"
					onclick={() => remove(key)}>×</button
				>
			{/if}
		</div>
	</li>
{/snippet}

{#if doc && fallback}
	<div class="profiles">
		<ol class="list" aria-label="Profiles">
			{#each profiles as p, i (p.key)}{@render row(p, i)}{/each}
			{@render row(fallback, profiles.length)}
		</ol>
		<TagInput
			id="playback-tags"
			label="Add a profile"
			placeholder="Add a tag…"
			tags={profiles.map((p) => p.label)}
			fixed={[DEFAULT_PROFILE_LABEL]}
			chips={false}
			suggestions={library.index?.tags ?? []}
			onadd={add}
			onremove={() => {}}
		/>
		<p class="muted small">
			A tune plays with the first profile, in this order, whose tag it has (a part also has its
			tune’s tags). Anything else plays with Default.
		</p>
	</div>
{/if}

<style>
	.profiles {
		display: grid;
		gap: var(--space-2);
	}

	p {
		margin: 0;
	}

	.small {
		font-size: 0.875rem;
	}

	.list {
		display: grid;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.profile {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-2);
		padding: var(--space-1) var(--space-1) var(--space-1) var(--space-2);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
	}

	.name {
		flex: 1 1 12rem;
		display: grid;
		min-width: 0;
	}

	.label {
		font-weight: 600;
	}

	.summary {
		font-size: 0.8125rem;
	}

	.buttons {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		margin-left: auto;
	}
</style>
