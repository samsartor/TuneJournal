import { generateAutomergeUrl } from '@automerge/automerge-repo';
import { expect, test, type Page } from '@playwright/test';
import {
	RELAY,
	addTune,
	card,
	cards,
	deepLinkOf,
	expectSynced,
	newDevice,
	open,
	syncStatus
} from './helpers';
import { PREVIEW2_PORT, PREVIEW_PORT } from './ports';

// A PR preview build (PUBLIC_PREVIEW_BRANCH, see playwright.config.ts) linked to a real library
// copies it into a sandbox: it follows the real library's changes, and never writes to it.
const PREVIEW_ORIGIN = `http://localhost:${PREVIEW_PORT}`;
// The same build on another port: another preview origin, like another branch's. Cookies are per
// host, so it shares the first one's, as previews on *.workers.dev share their parent domain's.
const PREVIEW2_ORIGIN = `http://localhost:${PREVIEW2_PORT}`;
const SHARED_SOURCE_COOKIE = 'tunejournal_preview_source';

/** Re-copy: an icon next to the sync status. */
const recopyButton = (page: Page) =>
	page.getByRole('button', { name: 'Re-copy from your library' });

/** The library this page shows. */
const libraryUrl = (page: Page) =>
	page.evaluate(() => localStorage.getItem('tunejournal.libraryUrl'));

/** The relay has everything, and the library shown is a sandbox copy: 🏖️ Copied. */
async function expectCopied(page: Page) {
	await expect(syncStatus(page)).toHaveAttribute('data-state', 'connected');
	await expect(syncStatus(page).locator('.label')).toHaveText('Copied');
	await expect(syncStatus(page)).toContainText('🏖️');
}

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
	// It's not a copy of anything, so it's "Synced", and there's nothing to Re-copy.
	await expectSynced(preview);
	await expect(recopyButton(preview)).toHaveCount(0);

	// Linking copies the library into the preview.
	await preview.goto(link);
	await expect(preview.getByTestId('preview-note')).toBeVisible();
	const confirm = preview.getByRole('group', { name: 'Confirm linking' });
	await expect(confirm.getByText('Copy this library into this preview?')).toBeVisible();
	await confirm.getByRole('button', { name: 'Copy into this preview' }).click();
	await expect(preview.getByText(/^Copied\./)).toBeVisible();
	await expect(card(preview, 'The Kesh')).toBeVisible();
	await expect(recopyButton(preview)).toBeVisible();
	await expect(banner.getByRole('button')).toHaveCount(0);
	await expectCopied(preview);
	expect(
		(await context.cookies(PREVIEW_ORIGIN)).find((c) => c.name === SHARED_SOURCE_COOKIE)
	).toMatchObject({ path: '/', sameSite: 'Lax', secure: false });

	// The real library's changes reach the copy.
	await addTune(page, info, { title: 'Drowsy Maggie' });
	await expect(card(preview, 'Drowsy Maggie')).toBeVisible();

	// The preview's changes stay in the preview, even once the copy is on the relay: another device
	// that opens the copy itself sees them, so they've reached the relay.
	await addTune(preview, info, { title: 'The Silver Spear' });
	await expectCopied(preview);
	const copyUrl = await libraryUrl(preview);
	expect(copyUrl).toMatch(/^automerge:/);
	const observer = await newDevice(browser, info);
	await open(observer.page);
	await observer.page.goto(`/link-device#${copyUrl}`);
	await observer.page
		.getByRole('group', { name: 'Confirm linking' })
		.getByRole('button', { name: 'Link this device' })
		.click();
	await expect(card(observer.page, 'The Silver Spear')).toBeVisible();
	await observer.context.close();
	await page.reload();
	await expect(cards(page)).toHaveCount(2);
	await expectSynced(page);
	await expect(card(page, 'The Silver Spear')).toHaveCount(0);

	// Another preview (same browser, another origin) picks up the link by itself, with a copy of
	// its own: the real library's pieces, not the first preview's changes.
	const other = await context.newPage();
	await open(other, `${PREVIEW2_ORIGIN}/`);
	await expect(cards(other)).toHaveCount(2);
	await expect(card(other, 'The Kesh')).toBeVisible();
	await expect(card(other, 'The Silver Spear')).toHaveCount(0);
	await expectCopied(other);
	await expect(recopyButton(other)).toBeVisible();
	// Its changes stay in it: neither the first preview nor the real library gets them.
	await addTune(other, info, { title: 'The Merry Blacksmith' });
	await expectCopied(other);

	// After a reload the preview still shows its copy and keeps following, as does the other one.
	await preview.reload();
	await expect(cards(preview)).toHaveCount(3);
	await expect(card(preview, 'The Merry Blacksmith')).toHaveCount(0);
	await addTune(page, info, { title: 'The Butterfly' });
	await expect(card(preview, 'The Butterfly')).toBeVisible();
	await expect(card(other, 'The Butterfly')).toBeVisible();
	await expect(cards(other)).toHaveCount(4);

	// Re-copy throws the preview's changes away and starts again from the real library.
	// The confirmation names the library it copies.
	const realUrl = link.slice(link.indexOf('#') + 1);
	let question = '';
	preview.once('dialog', (dialog) => {
		question = dialog.message();
		void dialog.accept();
	});
	await recopyButton(preview).click();
	await expect(preview.getByText(/^Copied again/)).toBeVisible();
	await expect(cards(preview)).toHaveCount(3);
	await expect(card(preview, 'The Silver Spear')).toHaveCount(0);
	expect(question).toContain(`this copy’s library (…${realUrl.slice(-6)})`);
	await expect(recopyButton(preview)).toBeVisible();
	await expectCopied(preview);

	// And still nothing reached the real library.
	await expect(cards(page)).toHaveCount(3);
	await expect(card(page, 'The Silver Spear')).toHaveCount(0);
	await expect(card(page, 'The Merry Blacksmith')).toHaveCount(0);
	await context.close();
});

test('a preview that can’t copy the library linked elsewhere says so, and can start empty', async ({
	browser
}, info) => {
	// Another preview was linked to a library the relay has never heard of.
	const { viewport, isMobile, hasTouch } = info.project.use;
	const context = await browser.newContext({
		viewport,
		isMobile,
		hasTouch,
		baseURL: PREVIEW_ORIGIN
	});
	await context.addCookies([
		{
			name: SHARED_SOURCE_COOKIE,
			value: encodeURIComponent(generateAutomergeUrl()),
			url: PREVIEW_ORIGIN
		}
	]);
	const preview = await context.newPage();
	await preview.routeWebSocket(/sync\.automerge\.org/, (ws) => ws.close());
	await preview.goto('/');

	// No silent fallback to an empty library: an error, with a way to try again or start empty.
	const error = preview.getByTestId('library-error');
	await expect(error).toContainText('Couldn’t copy the library you linked in another preview', {
		timeout: 30_000
	});
	await expect(error.getByRole('button', { name: 'Try again' })).toBeVisible();
	await error.getByRole('button', { name: 'Start an empty preview library' }).click();
	await expect(preview.getByText('No tunes yet')).toBeVisible();
	await expectSynced(preview);

	// The empty library sticks; the error doesn't come back.
	await preview.reload();
	await expect(preview.getByText('No tunes yet')).toBeVisible();
	await expect(error).toHaveCount(0);
	await context.close();
});

test('a preview can try again, and copies the library linked elsewhere once the relay has it', async ({
	browser
}, info) => {
	// The real library exists on one device, but hasn't reached the relay yet.
	const real = await newDevice(browser, info);
	let relayOpen = false;
	await real.page.routeWebSocket(RELAY, (ws) => {
		if (relayOpen) ws.connectToServer();
		else ws.close();
	});
	await real.page.goto('/');
	await addTune(real.page, info, { title: 'The Kesh' });
	const url = await libraryUrl(real.page);
	expect(url).toMatch(/^automerge:/);

	// Another preview was linked to it.
	const { viewport, isMobile, hasTouch } = info.project.use;
	const context = await browser.newContext({
		viewport,
		isMobile,
		hasTouch,
		baseURL: PREVIEW_ORIGIN
	});
	await context.addCookies([
		{ name: SHARED_SOURCE_COOKIE, value: encodeURIComponent(url!), url: PREVIEW_ORIGIN }
	]);
	const preview = await context.newPage();
	await preview.routeWebSocket(/sync\.automerge\.org/, (ws) => ws.close());
	await preview.goto('/');
	const error = preview.getByTestId('library-error');
	await expect(error).toContainText('Couldn’t copy the library you linked in another preview', {
		timeout: 30_000
	});

	// Once it's on the relay, Try again copies it.
	relayOpen = true;
	await real.context.setOffline(true);
	await real.context.setOffline(false);
	await expectSynced(real.page);
	await error.getByRole('button', { name: 'Try again' }).click();
	await expect(card(preview, 'The Kesh')).toBeVisible({ timeout: 15_000 });
	await expect(error).toHaveCount(0);
	await expectCopied(preview);
	await expect(recopyButton(preview)).toBeVisible();
	await real.context.close();
	await context.close();
});
