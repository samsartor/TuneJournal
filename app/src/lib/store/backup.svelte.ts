// Periodic backups of the library to Google Drive, as `.automerge` files in `TuneJournal/Backups/`
// (Settings → Backup). When one is due and which old ones go is in domain/backups.ts.
//
// Settings are per device, in localStorage, like the Drive connection they depend on
// (GisTokenSource): a device that never connected Drive can't back up there anyway. The backups
// themselves are shared: before backing up, a device lists the folder and goes by the newest file
// there, so devices on the same Google account don't each make one. The newest time seen, and the
// last failure, are cached here too, so Settings can show them without asking Drive.
//
// A scheduled backup only runs with a token in hand (`gdrive.silentClient`): asking Google for one
// may open a popup, which the browser blocks outside a click. When none is cached, the backup is
// left due, and Settings says so; "Back up now" is a click, so it may ask. Checks run when the
// library is ready (the root layout), hourly, when the app comes back into view, and when a click
// elsewhere got a token.
//
// Previews never back up: their library is a sandbox copy (store/preview.ts), and its backups
// would land among the real ones, where pruning could delete those.

import { preview } from '#lib/build.ts';
import {
	BACKUP_FOLDER,
	DEFAULT_BACKUP_SETTINGS,
	backupDue,
	backupName,
	backupsToDelete,
	newestBackup,
	normalizeBackupSettings,
	type BackupSettings
} from '#lib/domain/backups.ts';
import { TokenNeededError, type DriveClient } from '#lib/integrations/gdrive.ts';
import { gdrive } from './gdrive.svelte.ts';
import { library } from './library.svelte.ts';

const SETTINGS_KEY = 'tunejournal.driveBackup';
const STATUS_KEY = 'tunejournal.driveBackup.status';
const CHECK_EVERY_MS = 60 * 60 * 1000;

interface StoredStatus {
	/** When the newest backup on Drive was made, as last seen. */
	last?: number;
	/** Why the last attempt failed, if it did. */
	error?: string;
}

function read(key: string): unknown {
	try {
		const raw = globalThis.localStorage?.getItem(key);
		return raw ? JSON.parse(raw) : undefined;
	} catch {
		return undefined;
	}
}

function write(key: string, value: unknown) {
	try {
		globalThis.localStorage?.setItem(key, JSON.stringify(value));
	} catch {
		// Only this device's settings; they're back to the defaults next time.
	}
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

class DriveBackupStore {
	/** False in previews, which never back up. */
	readonly available = !preview;
	settings = $state<BackupSettings>({ ...DEFAULT_BACKUP_SETTINGS });
	last = $state<number>();
	error = $state<string>();
	running = $state(false);

	#started = false;

	/** Reads this device's settings, and checks now and then from here on. Browser only. */
	start() {
		this.#load();
		if (this.#started || !this.available) return;
		this.#started = true;
		setInterval(() => void this.check(), CHECK_EVERY_MS);
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible') void this.check();
		});
		gdrive.onToken(() => void this.check());
	}

	#load() {
		this.settings = normalizeBackupSettings(read(SETTINGS_KEY));
		const status = (read(STATUS_KEY) ?? {}) as StoredStatus;
		this.last = typeof status.last === 'number' ? status.last : undefined;
		this.error = typeof status.error === 'string' ? status.error : undefined;
	}

	#saveStatus() {
		write(STATUS_KEY, { last: this.last, error: this.error } satisfies StoredStatus);
	}

	/** Saves settings; day counts may be strings from an input, and are made whole numbers. */
	update(patch: Partial<Record<keyof BackupSettings, unknown>>) {
		this.settings = normalizeBackupSettings({ ...this.settings, ...patch });
		write(SETTINGS_KEY, this.settings);
		void this.check();
	}

	/** Whether a backup is due, going by the newest one seen. */
	due(now = Date.now()): boolean {
		return backupDue(this.last, this.settings.everyDays, now);
	}

	/**
	 * Backs up if one is due and it can without asking anything of the user: backups are on, Drive
	 * is connected with a token in hand, and the library is ready.
	 */
	async check(): Promise<void> {
		if (!this.available || !this.settings.enabled || this.running) return;
		if (!gdrive.connected || !gdrive.hasToken || library.status !== 'ready') return;
		// Another device may have backed up since, which only Drive knows; that's checked below.
		if (!this.due()) return;
		await this.#run(gdrive.silentClient, true);
	}

	/** "Back up now": from a click, so it may ask Google for a token. */
	async backUpNow(): Promise<void> {
		if (!this.available) throw new Error('Previews don’t back up to Google Drive');
		if (this.running) return;
		await this.#run(gdrive.client, false);
	}

	/** Updates the newest backup's time from Drive, if that needs no popup. For Settings. */
	async refresh(): Promise<void> {
		if (!this.available || this.running || !gdrive.connected || !gdrive.hasToken) return;
		try {
			const client = gdrive.silentClient;
			const files = await client.listFiles(await this.#folder(client));
			this.last = newestBackup(files) ?? this.last;
			this.#saveStatus();
		} catch (e) {
			if (!(e instanceof TokenNeededError)) console.warn('Couldn’t list Drive backups', e);
		}
	}

	async #folder(client: DriveClient): Promise<string> {
		return client.ensureFolder(BACKUP_FOLDER, await client.ensureFolder());
	}

	async #run(client: DriveClient, onlyIfDue: boolean) {
		this.running = true;
		try {
			const folder = await this.#folder(client);
			if (onlyIfDue) {
				const newest = newestBackup(await client.listFiles(folder));
				if (newest !== undefined) this.last = newest;
				if (!this.due()) {
					this.#saveStatus();
					return;
				}
			}
			const bytes = library.exportBinary() as Uint8Array<ArrayBuffer>;
			const made = Date.now();
			const uploaded = await client.upload(
				new Blob([bytes], { type: 'application/octet-stream' }),
				backupName(made),
				folder
			);
			this.last = made;
			this.error = undefined;
			try {
				const old = backupsToDelete(
					await client.listFiles(folder),
					this.settings.keepDays,
					Date.now(),
					uploaded.id
				);
				for (const file of old) await client.delete(file.id);
			} catch (e) {
				this.error = `Backed up, but couldn’t delete old backups. ${message(e)}`;
			}
		} catch (e) {
			// Without a token it's simply still due; Settings says so.
			if (e instanceof TokenNeededError) return;
			console.warn('Drive backup failed', e);
			this.error = message(e);
		} finally {
			this.running = false;
			this.#saveStatus();
		}
	}
}

export const driveBackup = new DriveBackupStore();
