<!--
	The library failed to open. In a preview (say, one that couldn't copy the library linked in
	another preview, store/preview.ts), it offers to try again, or to start an empty preview-only
	library. Shown wherever the app would otherwise wait for the library.
-->
<script lang="ts">
	import { preview } from '#lib/build.ts';
	import { library } from '#lib/store/library.svelte.ts';
	import { SharedCopyError } from '#lib/store/preview.ts';

	const shared = $derived(library.error instanceof SharedCopyError);
	let busy = $state(false);

	async function run(action: () => Promise<void>) {
		busy = true;
		try {
			await action();
		} finally {
			busy = false;
		}
	}
</script>

<div class="library-error" role="alert" data-testid="library-error">
	{#if preview}
		<p>
			{shared
				? (library.error as Error).message
				: `Couldn’t open this preview’s library: ${library.error instanceof Error ? library.error.message : String(library.error)}`}
		</p>
		<div class="buttons">
			<button type="button" disabled={busy} onclick={() => run(() => library.retry())}
				>Try again</button
			>
			<button
				type="button"
				class="btn-quiet"
				disabled={busy}
				onclick={() => run(() => library.startFresh())}>Start an empty preview library</button
			>
		</div>
	{:else}
		<p>Couldn’t open the library: {String(library.error)}</p>
	{/if}
</div>

<style>
	.library-error {
		display: grid;
		gap: var(--space-2);
		justify-items: start;
	}

	p {
		margin: 0;
	}

	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
</style>
