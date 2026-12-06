<!--
	A strip at the top of every page of a PR preview build (lib/build.ts), so a preview is never
	mistaken for the real app. (Re-copy sits by the sync status: RecopyButton.svelte.) It publishes
	its height as --banner-h, so full-height layouts leave room for it.
-->
<script lang="ts">
	import type { PreviewBuild } from '#lib/build.ts';

	let { build }: { build: PreviewBuild } = $props();

	let strip = $state<HTMLElement>();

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
</style>
