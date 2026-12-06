<!--
	Re-copy, in a preview (store/preview.ts): throws away the preview's library and copies the real
	one again, as it is now. An icon by the sync status, shown only when there's something to copy.
-->
<script lang="ts">
	import { library } from '#lib/store/library.svelte.ts';
	import { recopySource, type RecopySource } from '#lib/store/preview.ts';
	import { ui } from './state.svelte.ts';

	let busy = $state(false);

	// Bumped when the page comes back into view: another preview may have linked another library.
	let looked = $state(0);
	const lookAgain = () => looked++;

	// What Re-copy would copy: re-read when the active library changes (linking, Re-copy), and
	// when the page is back in view.
	const source = $derived.by(() => {
		void looked;
		return library.status === 'ready' ? recopySource(library.url) : undefined;
	});

	/** The end of a library's URL, enough to tell libraries apart. */
	const short = (url: string) => `…${url.slice(-6)}`;

	function describe(source: RecopySource) {
		return source.kind === 'own'
			? `this copy’s library (${short(source.url)})`
			: `the library you last linked (${short(source.url)})${source.own ? `, not this copy’s library (${short(source.own)})` : ''}`;
	}

	async function recopy() {
		// Resolved once: what's confirmed is what's copied.
		const chosen = recopySource(library.url);
		if (!chosen) return lookAgain();
		const ok = confirm(
			`Throw away this preview’s library, with every change made in this preview, and copy ${describe(chosen)} as it is now?`
		);
		if (!ok) return;
		busy = true;
		try {
			await library.recopy(chosen.url);
			const count = library.index?.live.length ?? 0;
			ui.showToast(`Copied again: ${count} ${count === 1 ? 'piece' : 'pieces'}.`);
		} catch (e) {
			console.warn('Re-copy failed', e);
			ui.showToast(`Couldn’t copy the library again: ${e instanceof Error ? e.message : e}`);
		} finally {
			busy = false;
			lookAgain();
		}
	}

	function onVisibility() {
		if (document.visibilityState === 'visible') lookAgain();
	}
</script>

<svelte:window onfocus={lookAgain} />
<svelte:document onvisibilitychange={onVisibility} />

{#if source}
	<button
		type="button"
		class="icon-btn recopy"
		class:busy
		onclick={recopy}
		disabled={busy}
		aria-label="Re-copy from your library"
		title={busy ? 'Copying…' : `Re-copy from your library: ${describe(source)}`}
		data-testid="recopy">↻</button
	>
{/if}

<style>
	.recopy {
		min-width: 2rem;
		min-height: 2rem;
		border-radius: 50%;
		font-size: 1.125rem;
	}

	.busy {
		animation: spin 1s linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.busy {
			animation: none;
		}
	}
</style>
