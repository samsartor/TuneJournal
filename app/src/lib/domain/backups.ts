// Periodic backups to Google Drive (Settings → Backup): when one is due, and which old ones go.
// Pure, so the store (store/backup.svelte.ts) only does the Drive calls and the bookkeeping.

import type { Timestamp } from './types.ts';

export const DAY = 24 * 60 * 60 * 1000;
/** The folder backups go in, inside the app's `TuneJournal/` folder. */
export const BACKUP_FOLDER = 'Backups';

export interface BackupSettings {
	enabled: boolean;
	/** A backup runs once the newest one is this many days old. */
	everyDays: number;
	/** After a backup, older backups than this are deleted. The newest always stays. */
	keepDays: number;
}

export const DEFAULT_BACKUP_SETTINGS: BackupSettings = {
	enabled: false,
	everyDays: 1,
	keepDays: 30
};

const MAX_DAYS = 3650;

/** A whole number of days, at least 1; `fallback` for anything that isn't a number. */
export function clampDays(value: unknown, fallback: number): number {
	const n =
		typeof value === 'number'
			? value
			: typeof value === 'string' && value.trim()
				? Number(value)
				: NaN;
	if (!Number.isFinite(n)) return fallback;
	return Math.min(MAX_DAYS, Math.max(1, Math.round(n)));
}

/** Settings as stored, made whole and sane. */
export function normalizeBackupSettings(raw: unknown): BackupSettings {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<
		Record<keyof BackupSettings, unknown>
	>;
	return {
		enabled: r.enabled === true,
		everyDays: clampDays(r.everyDays, DEFAULT_BACKUP_SETTINGS.everyDays),
		keepDays: clampDays(r.keepDays, DEFAULT_BACKUP_SETTINGS.keepDays)
	};
}

/**
 * Leeway on "N days old": checks run hourly and on start, so without it a daily backup would
 * creep later by up to an hour each day.
 */
export const DUE_SLACK = 60 * 60 * 1000;

/** When the next backup is due: now if there's never been one. */
export function nextBackupAt(last: Timestamp | undefined, everyDays: number): Timestamp {
	return last === undefined ? -Infinity : last + everyDays * DAY - DUE_SLACK;
}

/** Whether a backup is due, given when the newest one was made. */
export function backupDue(last: Timestamp | undefined, everyDays: number, now: Timestamp): boolean {
	return now >= nextBackupAt(last, everyDays);
}

/** A backup's file name: like an export's, with the time too, as there can be several a day. */
export function backupName(now: Timestamp): string {
	const iso = new Date(now).toISOString();
	return `tunejournal-${iso.slice(0, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}.automerge`;
}

/** Only files that look like ours are ever deleted, whatever else ends up in the folder. */
export const isBackupFile = (name: string) => /^tunejournal-.*\.automerge$/.test(name);

export interface BackupFile {
	id: string;
	name: string;
	/** As Drive reports it (RFC 3339). */
	createdTime: string;
}

/** The newest backup's time, if there is one. */
export function newestBackup(files: readonly BackupFile[]): Timestamp | undefined {
	let newest: Timestamp | undefined;
	for (const f of files) {
		const at = Date.parse(f.createdTime);
		if (isBackupFile(f.name) && Number.isFinite(at) && (newest === undefined || at > newest))
			newest = at;
	}
	return newest;
}

/**
 * The backups to delete: those more than `keepDays` old, except the newest (so there's always one,
 * however long it's been) and `keep` (the one just made). Files that aren't backups, or whose
 * time can't be read, stay.
 */
export function backupsToDelete(
	files: readonly BackupFile[],
	keepDays: number,
	now: Timestamp,
	keep?: string
): BackupFile[] {
	const dated = files
		.filter((f) => isBackupFile(f.name))
		.map((f) => ({ f, at: Date.parse(f.createdTime) }))
		.filter(({ at }) => Number.isFinite(at))
		.sort((a, b) => b.at - a.at);
	const cutoff = now - keepDays * DAY;
	return dated
		.slice(1)
		.filter(({ f, at }) => at < cutoff && f.id !== keep)
		.map(({ f }) => f);
}
