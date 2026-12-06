import { describe, expect, it } from 'vitest';
import {
	DAY,
	DEFAULT_BACKUP_SETTINGS,
	DUE_SLACK,
	backupDue,
	backupName,
	backupsToDelete,
	newestBackup,
	normalizeBackupSettings,
	type BackupFile
} from './backups';

const NOW = Date.parse('2026-12-06T12:00:00Z');
const file = (id: string, daysAgo: number, name = `tunejournal-${id}.automerge`): BackupFile => ({
	id,
	name,
	createdTime: new Date(NOW - daysAgo * DAY).toISOString()
});

describe('settings', () => {
	it('defaults to off, daily, kept for 30 days', () => {
		expect(normalizeBackupSettings(undefined)).toEqual(DEFAULT_BACKUP_SETTINGS);
		expect(DEFAULT_BACKUP_SETTINGS).toEqual({ enabled: false, everyDays: 1, keepDays: 30 });
	});

	it('keeps day counts whole and at least 1', () => {
		expect(normalizeBackupSettings({ enabled: true, everyDays: 0, keepDays: 7.6 })).toEqual({
			enabled: true,
			everyDays: 1,
			keepDays: 8
		});
		expect(normalizeBackupSettings({ everyDays: 'x', keepDays: null, enabled: 'yes' })).toEqual(
			DEFAULT_BACKUP_SETTINGS
		);
		expect(normalizeBackupSettings({ everyDays: '3' }).everyDays).toBe(3);
	});
});

describe('backupDue', () => {
	it('is due with no backup at all', () => {
		expect(backupDue(undefined, 1, NOW)).toBe(true);
	});

	it('is due once the newest backup is N days old, give or take the slack', () => {
		expect(backupDue(NOW - DAY + DUE_SLACK + 1, 1, NOW)).toBe(false);
		expect(backupDue(NOW - DAY + DUE_SLACK, 1, NOW)).toBe(true);
		expect(backupDue(NOW - 2 * DAY, 3, NOW)).toBe(false);
		expect(backupDue(NOW - 3 * DAY, 3, NOW)).toBe(true);
	});
});

describe('backupName', () => {
	it('is like an export, with the time', () => {
		expect(backupName(Date.parse('2026-12-06T09:05:30Z'))).toBe(
			'tunejournal-2026-12-06-0905.automerge'
		);
	});
});

describe('newestBackup', () => {
	it('takes the newest backup, ignoring other files', () => {
		expect(newestBackup([])).toBeUndefined();
		expect(newestBackup([file('a', 3), file('b', 1), file('c', 0, 'notes.txt')])).toBe(NOW - DAY);
	});
});

describe('backupsToDelete', () => {
	it('deletes backups older than the cutoff', () => {
		const files = [file('new', 0), file('mid', 10), file('old', 31), file('older', 60)];
		expect(backupsToDelete(files, 30, NOW).map((f) => f.id)).toEqual(['old', 'older']);
	});

	it('always keeps the newest, however old', () => {
		const files = [file('a', 90), file('b', 100)];
		expect(backupsToDelete(files, 30, NOW).map((f) => f.id)).toEqual(['b']);
	});

	it('never deletes the one just made', () => {
		// Clocks disagree: the new one looks old and isn't the newest by Drive's time.
		const files = [file('other', 0), file('just-made', 45), file('old', 50)];
		expect(backupsToDelete(files, 30, NOW, 'just-made').map((f) => f.id)).toEqual(['old']);
	});

	it('leaves files that aren’t backups, or have no readable time', () => {
		const files = [
			file('new', 0),
			file('mine', 40, 'my notes.automerge'),
			{ id: 'bad', name: 'tunejournal-bad.automerge', createdTime: 'nope' }
		];
		expect(backupsToDelete(files, 30, NOW)).toEqual([]);
	});
});
