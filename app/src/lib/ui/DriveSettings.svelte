<!--
	Settings → Google Drive: connects or disconnects this device.
-->
<script lang="ts">
	import { gdrive } from '#lib/store/gdrive.svelte.ts';
	import { ui } from './state.svelte.ts';

	const uid = $props.id();

	async function connect() {
		try {
			await gdrive.connect();
		} catch (err) {
			ui.showToast(`Google Drive: ${err instanceof Error ? err.message : err}`);
		}
	}
</script>

<section aria-labelledby="{uid}-heading" data-testid="drive-settings">
	<h2 id="{uid}-heading">Google Drive</h2>
	<p class="muted small">
		Uploads are backed up to a <code>TuneJournal</code> folder in your Drive, so your other devices can
		play them. TuneJournal only sees files you pick or it created.
	</p>

	<div class="buttons" data-testid="drive-status">
		{#if gdrive.connected}
			<span class="connected">Connected on this device.</span>
			<button type="button" class="btn-quiet" onclick={() => gdrive.disconnect()}>Disconnect</button
			>
		{:else}
			<span>Not connected on this device.</span>
			<button type="button" onclick={connect}>Connect Google Drive</button>
		{/if}
	</div>
</section>

<style>
	section p {
		margin: 0 0 var(--space-2);
	}

	h2 {
		margin: 0 0 var(--space-2);
		font-size: 1.0625rem;
	}

	.small {
		font-size: 0.875rem;
	}

	.buttons {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		margin-bottom: var(--space-2);
	}
</style>
