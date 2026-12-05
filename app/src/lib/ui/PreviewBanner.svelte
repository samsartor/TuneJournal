<!--
	A strip at the top of every page of a PR preview build (lib/build.ts), so a preview is never
	mistaken for the real app, and saying whether its library is a sandbox copy. It publishes its
	height as --banner-h, so full-height layouts leave room for it.
-->
<script lang="ts">
	import type { PreviewBuild } from '#lib/build.ts';
	import { library } from '#lib/store/library.svelte.ts';
	import { sandboxSource } from '#lib/store/preview.ts';
	import { ui } from './state.svelte.ts';

	let { build }: { build: PreviewBuild } = $props();

	let strip = $state<HTMLElement>();
	let busy = $state(false);

	// Re-read when the active library changes (linking, Re-copy).
	const source = $derived(library.status === 'ready' ? sandboxSource(library.url) : undefined);

	async function recopy() {
		const ok = confirm(
			'Throw away this sandbox copy, with every change made in this preview, and copy the library again as it is now?'
		);
		if (!ok) return;
		busy = true;
		try {
			await library.recopy();
			const count = library.index?.live.length ?? 0;
			ui.showToast(`Copied again: ${count} ${count === 1 ? 'piece' : 'pieces'}.`);
		} catch (e) {
			console.warn('Re-copy failed', e);
			ui.showToast(`Couldn’t copy the library again: ${e instanceof Error ? e.message : e}`);
		} finally {
			busy = false;
		}
	}

	$effect(() => {
		const el = strip;
		const root = document.documentElement;
		if (!el) return;
		const observer = new ResizeObserver(() =>
			root.style.setProperty('--banner-h', `${el.offsetHeight}px`)
		);
		observer.observe(el);
		return () => {
			observer.disconnect();
			root.style.setProperty('--banner-h', '0px');
		};
	});
</script>

<aside class="banner" aria-label="Preview build" data-testid="preview-banner" bind:this={strip}>
	<span class="build">
		<strong>Preview</strong> · <span class="branch" title={build.branch}>{build.branch}</span>
		{#if build.commit}<code>{build.commit}</code>{/if}
	</span>
	{#if source}
		<span class="mode" data-testid="preview-mode">Sandbox copy — changes stay in this preview</span>
		<button type="button" class="recopy" onclick={recopy} disabled={busy}
			>{busy ? 'Copying…' : 'Re-copy'}</button
		>
	{:else if source === null}
		<span class="mode" data-testid="preview-mode">Preview-only library</span>
	{/if}
</aside>

<style>
	.banner {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 var(--space-2);
		padding: calc(var(--space-1) + env(safe-area-inset-top)) var(--space-3) var(--space-1);
		background: var(--color-accent-soft);
		color: var(--color-text);
		border-bottom: 1px solid var(--color-accent);
		font-size: 0.8125rem;
		line-height: 1.4;
	}

	.build {
		display: inline-flex;
		align-items: baseline;
		gap: 0.25em;
		min-width: 0;
		max-width: 100%;
	}

	.branch {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	code {
		color: var(--color-muted);
	}

	.mode {
		color: var(--color-muted);
	}

	.recopy {
		min-height: 1.75rem;
		margin-left: auto;
		padding: 0 var(--space-2);
		border-radius: calc(var(--radius) * 0.5);
		background: var(--color-surface);
		color: var(--color-text);
		border: 1px solid var(--color-border);
		font-size: inherit;
	}
</style>
