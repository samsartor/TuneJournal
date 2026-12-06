import { expect, test } from '@playwright/test';
import { addTune, card, open } from './helpers';
import { PREVIEW_PORT } from './ports';

test('exports the library and merges a backup back in', async ({ page }, info) => {
	await open(page);
	await addTune(page, info, { title: 'The Silver Spear', tags: ['Reel'] });

	await page.getByRole('link', { name: 'Settings' }).click();
	await expect(page.getByTestId('library-url')).toHaveText(/^automerge:/);
	await expect(page.getByText('1 piece')).toBeVisible();

	const [binary] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Export .automerge' }).click()
	]);
	expect(binary.suggestedFilename()).toMatch(/^tunejournal-\d{4}-\d\d-\d\d\.automerge$/);
	const backup = info.outputPath('backup.automerge');
	await binary.saveAs(backup);

	const [json] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Export JSON' }).click()
	]);
	const snapshot = JSON.parse(await readDownload(json));
	expect(Object.values(snapshot.pieces)).toMatchObject([{ title: 'The Silver Spear' }]);

	// Importing asks first, then merges without duplicating anything.
	await page.getByLabel('Choose a backup file').setInputFiles(backup);
	await expect(page.getByText(/Merge .*backup\.automerge.* into this library\?/)).toBeVisible();
	await page.getByRole('button', { name: 'Merge into library' }).click();
	await expect(page.getByText('Merged the backup into this library.')).toBeVisible();
	await expect(page.getByText('1 piece')).toBeVisible();

	await page.getByRole('link', { name: '← All pieces' }).click();
	await expect(card(page, 'The Silver Spear')).toBeVisible();
});

async function readDownload(download: import('@playwright/test').Download) {
	const chunks: Buffer[] = [];
	for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks).toString('utf8');
}

test('periodic Drive backups: off by default, and the settings stay on this device', async ({
	page
}) => {
	// Nothing here talks to Google: Drive isn't connected.
	const google: string[] = [];
	await page.route(/google(apis)?\.com/, (route) => {
		google.push(route.request().url());
		return route.abort();
	});
	await open(page, '/settings');
	const backup = page.getByTestId('drive-backup');
	const toggle = backup.getByLabel('Back up to Google Drive');
	const every = backup.getByLabel('Back up every');
	const keep = backup.getByLabel('Delete backups older than');
	// The box sits in the row with the exports; its options show only once it's checked.
	await expect(toggle).not.toBeChecked();
	await expect(every).toHaveCount(0);
	await expect(backup.getByRole('button', { name: 'Back up now' })).toHaveCount(0);

	await toggle.check();
	await expect(every).toHaveValue('1');
	await expect(keep).toHaveValue('30');
	await expect(backup.getByTestId('backup-status')).toContainText('No backups on Drive yet.');
	await expect(backup.getByRole('button', { name: 'Back up now' })).toBeEnabled();
	await every.fill('3');
	await every.press('Tab');
	await keep.fill('14');
	await keep.press('Tab');
	await expect(backup.getByText('Connect Google Drive above to back up there.')).toBeVisible();

	await page.reload();
	await expect(toggle).toBeChecked();
	await expect(every).toHaveValue('3');
	await expect(keep).toHaveValue('14');
	// Never backed up, so one's due; with no token in hand it waits for Back up now.
	await expect(backup.getByTestId('backup-status')).toContainText('Backup due.');

	await every.fill('0');
	await every.press('Tab');
	await expect(every).toHaveValue('1');
	await keep.fill('2.4');
	await keep.press('Tab');
	await expect(keep).toHaveValue('2');

	await toggle.uncheck();
	await expect(every).toHaveCount(0);
	await page.reload();
	await expect(toggle).not.toBeChecked();
	await toggle.check();
	await expect(every).toHaveValue('1');
	await expect(keep).toHaveValue('2');
	expect(google).toEqual([]);
});

test('a preview never backs up to Drive', async ({ page }) => {
	await open(page, `http://localhost:${PREVIEW_PORT}/settings`);
	const backup = page.getByTestId('drive-backup');
	await expect(backup.getByTestId('backup-preview-note')).toContainText(
		'Backups to Google Drive are off in previews'
	);
	await expect(backup.getByLabel('Back up to Google Drive')).toBeDisabled();
	await expect(backup.getByLabel('Back up every')).toHaveCount(0);
	await expect(backup.getByRole('button', { name: 'Back up now' })).toHaveCount(0);
});
