<!--
	Settings → Backup: the row of backup buttons (the exports, passed in as children) ending in a
	"Back up to Google Drive" box. Checking it turns on periodic backups to TuneJournal/Backups
	(store/backup.svelte.ts) and shows their timing and status below the row.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { relativeTime } from '#lib/domain/format.ts';
	import { driveBackup } from '#lib/store/backup.svelte.ts';
	import { gdrive } from '#lib/store/gdrive.svelte.ts';
	import { library } from '#lib/store/library.svelte.ts';
	import type { Snippet } from 'svelte';
	import { ui } from './state.svelte.ts';

	let { children }: { children: Snippet } = $props();

	const uid = $props.id();
	const settings = $derived(driveBackup.settings);
	const available = driveBackup.available;
	const due = $derived(
		available && settings.enabled && !driveBackup.running && driveBackup.due(ui.now)
	);

	onMount(() => {
		void driveBackup.refresh();
	});

	/** Saves a day count, then shows what was saved: it's kept whole and at least 1. */
	function setDays(key: 'everyDays' | 'keepDays', input: HTMLInputElement) {
		if (input.value.trim()) driveBackup.update({ [key]: input.value });
		input.value = String(driveBackup.settings[key]);
	}
</script>

<div class="drive-backup" data-testid="drive-backup">
	<div class="buttons">
		{@render children()}
		<label class="box" class:on={settings.enabled && available}>
			<input
				type="checkbox"
				checked={settings.enabled}
				disabled={!available}
				onchange={(e) => driveBackup.update({ enabled: e.currentTarget.checked })}
			/>
			Back up to Google Drive
		</label>
	</div>
	{#if !available}
		<p class="muted small note" data-testid="backup-preview-note">
			Backups to Google Drive are off in previews. A preview’s library is a copy, and its backups
			would land among your real ones, where clearing out old backups could delete them. Export
			<code>.automerge</code> still works.
		</p>
	{/if}

	{#if settings.enabled && available}
		<div class="options">
			<div class="row">
				<label for="{uid}-every">Back up every</label>
				<input
					id="{uid}-every"
					type="number"
					min="1"
					inputmode="numeric"
					value={settings.everyDays}
					onchange={(e) => setDays('everyDays', e.currentTarget)}
				/>
				<span>{settings.everyDays === 1 ? 'day' : 'days'}</span>
			</div>
			<div class="row">
				<label for="{uid}-keep">Delete backups older than</label>
				<input
					id="{uid}-keep"
					type="number"
					min="1"
					inputmode="numeric"
					value={settings.keepDays}
					onchange={(e) => setDays('keepDays', e.currentTarget)}
				/>
				<span>{settings.keepDays === 1 ? 'day' : 'days'}</span>
			</div>
			<p class="muted small">
				Backups are <code>.automerge</code> files in <code>TuneJournal/Backups</code> in your Drive. The
				newest is always kept. These settings are for this device, but a recent backup from any of your
				devices counts.
			</p>

			<p data-testid="backup-status">
				{#if driveBackup.last !== undefined}
					Last backup <time datetime={new Date(driveBackup.last).toISOString()}
						>{relativeTime(driveBackup.last, ui.now)}</time
					>.
				{:else}
					No backups on Drive yet.
				{/if}
				{#if due}<strong class="due">Backup due.</strong>{/if}
			</p>
			{#if driveBackup.error}
				<p class="error" role="alert">Last backup failed: {driveBackup.error}</p>
			{/if}
			{#if due && gdrive.connected}
				<p class="muted small">
					Backups run by themselves while Google Drive is signed in; it signs out after an hour or
					so. Back up now signs in again.
				</p>
			{:else if !gdrive.connected}
				<p class="muted small">Connect Google Drive above to back up there.</p>
			{/if}
			<div class="buttons">
				<button
					type="button"
					class="btn-quiet"
					onclick={() => driveBackup.backUpNow()}
					disabled={driveBackup.running || library.status !== 'ready'}
					>{driveBackup.running ? 'Backing up…' : 'Back up now'}</button
				>
			</div>
		</div>
	{/if}
</div>

<style>
	.options {
		margin-top: var(--space-3);
	}

	.note {
		margin-top: var(--space-2);
	}

	p {
		margin: 0 0 var(--space-2);
	}

	.small {
		font-size: 0.875rem;
	}

	/* Sits in the row of buttons, so it looks like one: a bordered box that fills in when on. */
	.box {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--touch);
		padding: 0 var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		cursor: pointer;
	}

	.box.on {
		background: var(--color-accent-soft);
		border-color: var(--color-accent);
	}

	.box:has(input:disabled) {
		opacity: 0.5;
		cursor: default;
	}

	.row {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin-bottom: var(--space-2);
	}

	.row input {
		width: 5rem;
	}

	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.due {
		color: var(--color-accent);
	}

	.error {
		color: var(--color-danger);
	}
</style>
