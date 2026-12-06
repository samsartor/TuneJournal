<script lang="ts">
	import '../app.css';
	import { onMount, untrack } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { preview } from '#lib/build.ts';
	import { library } from '#lib/store/library.svelte.ts';
	import { pwaUpdate } from '#lib/pwa/update.svelte.ts';
	import { audioFiles } from '#lib/store/audio.svelte.ts';
	import { driveBackup } from '#lib/store/backup.svelte.ts';
	import { feel } from '#lib/store/feel.svelte.ts';
	import { gdrive } from '#lib/store/gdrive.svelte.ts';
	import FeelPrompt from '#lib/ui/FeelPrompt.svelte';
	import FeelView from '#lib/ui/FeelView.svelte';
	import PlayerBar from '#lib/ui/PlayerBar.svelte';
	import PreviewBanner from '#lib/ui/PreviewBanner.svelte';
	import Toasts from '#lib/ui/Toasts.svelte';
	import { ui } from '#lib/ui/state.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	// Shuffle is full-screen with a player of its own (§6.5), so the mini-player bar steps aside.
	const fullScreen = $derived(page.route.id?.startsWith('/shuffle') ?? false);

	// "← Shuffle" on a detail view only lasts while you stay on the piece you opened from Shuffle.
	afterNavigate(({ to }) => {
		const from = ui.shuffleReturn;
		if (from && to?.url.pathname !== resolve('/(main)/piece/[id]', { id: from.id })) {
			ui.shuffleReturn = undefined;
		}
	});

	onMount(() => {
		library.load();
		pwaUpdate.start();
		ui.startClock();
		gdrive.init();
		driveBackup.start();
		void audioFiles.refresh();
	});

	// A Drive backup, if one's due, once the library is ready (and again after switching libraries).
	$effect(() => {
		if (library.status === 'ready') untrack(() => void driveBackup.check());
	});
</script>

{#if preview}<PreviewBanner build={preview} />{/if}
{@render children()}

{#if !fullScreen}<PlayerBar />{/if}
<!-- The Feel view opens from the player bar, Shuffle's player and Settings (§6.6). -->
{#if feel.open}<FeelView />{/if}
<FeelPrompt />
<Toasts />
