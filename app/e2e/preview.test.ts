import { expect, test } from '@playwright/test';
import { addTune, card, cards, deepLinkOf, expectSynced, open } from './helpers';
import { PREVIEW_PORT } from './ports';

// A PR preview build (PUBLIC_PREVIEW_BRANCH, see playwright.config.ts) linked to a real library
// copies it into a sandbox: it follows the real library's changes, and never writes to it.
const PREVIEW_ORIGIN = `http://localhost:${PREVIEW_PORT}`;

test('a preview copies the real library, keeps up with it, and never writes to it', async ({
	page,
	browser
}, info) => {
	// Production: no banner, and a library on the relay.
	await open(page);
	await expect(page.getByTestId('preview-banner')).toHaveCount(0);
	await addTune(page, info, { title: 'The Kesh', tags: ['Jig'] });
	await expectSynced(page);
	const link = (await deepLinkOf(page)).replace(/^https?:\/\/[^/]+/, PREVIEW_ORIGIN);

	// The preview starts with a library of its own.
	const { viewport, isMobile, hasTouch } = info.project.use;
	const context = await browser.newContext({
		viewport,
		isMobile,
		hasTouch,
		baseURL: PREVIEW_ORIGIN
	});
	const preview = await context.newPage();
	await open(preview);
	const banner = preview.getByTestId('preview-banner');
	await expect(banner).toContainText('Preview · e2e-preview');
	await expect(banner.getByTestId('preview-mode')).toHaveText('Preview-only library');

	// Linking copies the library into the preview.
	await preview.goto(link);
	await expect(preview.getByTestId('preview-note')).toBeVisible();
	const confirm = preview.getByRole('group', { name: 'Confirm linking' });
	await expect(confirm.getByText('Copy this library into this preview?')).toBeVisible();
	await confirm.getByRole('button', { name: 'Copy into this preview' }).click();
	await expect(preview.getByText(/^Copied\./)).toBeVisible();
	await expect(card(preview, 'The Kesh')).toBeVisible();
	await expect(banner.getByTestId('preview-mode')).toHaveText(
		'Sandbox copy — changes stay in this preview'
	);

	// The real library's changes reach the copy.
	await addTune(page, info, { title: 'Drowsy Maggie' });
	await expect(card(preview, 'Drowsy Maggie')).toBeVisible();

	// The preview's changes stay in the preview, even once the copy is on the relay.
	await addTune(preview, info, { title: 'The Silver Spear' });
	await expectSynced(preview);
	await page.reload();
	await expect(cards(page)).toHaveCount(2);
	await expectSynced(page);
	await expect(card(page, 'The Silver Spear')).toHaveCount(0);

	// After a reload the preview still shows its copy and keeps following.
	await preview.reload();
	await expect(cards(preview)).toHaveCount(3);
	await addTune(page, info, { title: 'The Butterfly' });
	await expect(card(preview, 'The Butterfly')).toBeVisible();

	// Re-copy throws the preview's changes away and starts again from the real library.
	preview.once('dialog', (dialog) => dialog.accept());
	await banner.getByRole('button', { name: 'Re-copy' }).click();
	await expect(preview.getByText(/^Copied again/)).toBeVisible();
	await expect(cards(preview)).toHaveCount(3);
	await expect(card(preview, 'The Silver Spear')).toHaveCount(0);
	await expect(banner.getByTestId('preview-mode')).toHaveText(
		'Sandbox copy — changes stay in this preview'
	);

	// And still nothing reached the real library.
	await expect(cards(page)).toHaveCount(3);
	await expect(card(page, 'The Silver Spear')).toHaveCount(0);
	await context.close();
});
