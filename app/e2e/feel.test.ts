// The Feel view (PLAN.md §6.6, §14 "Feel view"): opened from the player on a synthesized tune, a
// temporary draft of how it plays, with the macro sliders and a piano roll of per-step edits on
// top of them; the discard prompt when another piece loads; Save to a tag; Edit from Settings.

import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { RELAY, addTune, backToList, card, open } from './helpers';
import { wav } from './media';
import { addCooleys, mockTheSession } from './thesession';

test.beforeEach(async ({ page }) => {
	await page.routeWebSocket(RELAY, (ws) => ws.close());
	await mockTheSession(page);
	await open(page);
});

const player = (page: Page) => page.getByTestId('player');
const clip = (page: Page, name: string | RegExp) => page.getByRole('listitem', { name });
const renders = async (page: Page) => Number(await player(page).getAttribute('data-renders'));
const options = (view: Locator) => view.getByRole('group', { name: 'Playback settings' });
/** A step's drawn (effective) gain. */
const gainOf = async (step: Locator) => Number(await step.getAttribute('data-gain'));

/** The synth renderings in the audio cache (OPFS), by cache key. */
async function cachedRenderings(page: Page): Promise<string[]> {
	return page.evaluate(async () => {
		const root = await navigator.storage.getDirectory();
		const dir = await root.getDirectoryHandle('audio', { create: true });
		const names: string[] = [];
		for await (const [name] of dir as unknown as AsyncIterable<[string, unknown]>) {
			const id = decodeURIComponent(name);
			if (id.startsWith('synth:')) names.push(id);
		}
		return names;
	});
}

/** Adds Cooley's with setting 1 and leaves its detail view open. */
async function addCooleysSetting(page: Page, info: TestInfo) {
	const dialog = await addCooleys(page, info, "Cooley's");
	await dialog.getByRole('button', { name: /^Setting 1, E dor:/ }).click();
	await dialog.getByRole('button', { name: 'Done' }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByRole('heading', { level: 1, name: "Cooley's" })).toBeVisible();
}

/** Plays Cooley's synthesized setting from its detail view, then pauses it. */
async function playCooleys(page: Page) {
	await clip(page, 'thesession.org').getByRole('button', { name: 'Play thesession.org' }).click();
	await expect(player(page)).toHaveAttribute('data-playing', 'true', { timeout: 20_000 });
	await player(page).getByRole('button', { name: 'Pause' }).click();
}

/** Optional screenshots for review: SHOTS=<dir> npm run test:e2e -- feel */
async function shot(page: Page, info: TestInfo, name: string) {
	const dir = process.env.SHOTS;
	if (dir) await page.screenshot({ path: `${dir}/${info.project.name}-${name}.png` });
}

async function openPiece(page: Page, info: TestInfo, title: string) {
	if (await page.getByRole('link', { name: '← All pieces' }).isVisible())
		await backToList(page, info);
	await card(page, title).getByRole('link', { name: title }).click();
	await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

test('the Feel view: steps on top of the sliders, a draft, the discard prompt, saving, and Edit from Settings', async ({
	page
}, info) => {
	test.setTimeout(180_000);
	// Another piece with a real recording, to load in the player later.
	await addTune(page, info, { title: 'Other tune' });
	await openPiece(page, info, 'Other tune');
	await page
		.getByLabel('Upload a file')
		.setInputFiles({ name: 'other-take.wav', mimeType: 'audio/wav', buffer: wav(4) });
	await expect(clip(page, 'other-take')).toBeVisible();
	await backToList(page, info);

	await addCooleysSetting(page, info);
	await playCooleys(page);
	const bar = player(page);
	await expect.poll(() => renders(page)).toBeGreaterThan(0);

	// Opened from the player: a draft of the Reel profile, in 4/4, eight steps.
	await bar.getByRole('button', { name: 'Feel' }).click();
	const view = page.getByRole('dialog', { name: 'Feel' });
	await expect(view.getByTestId('feel-source')).toHaveText(/From Reel/);
	await expect(view.getByTestId('feel-source')).not.toContainText('edited');
	await expect(view.getByTestId('feel-meter')).toHaveText('4/4');
	const steps = view.getByTestId('feel-step');
	await expect(steps).toHaveCount(8);
	// Emphasis by beat: the downbeat and the middle of the bar (quavers 1 and 5) are marked, the
	// off-beat quavers a little below average. The Reel's accent (+30): quaver 2 at ×(1 − 0.15 ×
	// 0.425).
	await expect(steps.nth(0)).toHaveAttribute('data-weight', '1.000');
	await expect(steps.nth(4)).toHaveAttribute('data-weight', '0.700');
	await expect(steps.nth(2)).toHaveAttribute('data-weight', '0.000');
	const second = steps.nth(1);
	const off = 1 - 0.15 * 0.425;
	expect(await gainOf(second)).toBeCloseTo(off, 2);

	// The second step's gain, from the keyboard: four steps up is ×1.2 on top of the accent.
	await view.getByRole('button', { name: 'Next step' }).click();
	const step = view.getByRole('group', { name: 'Step 2' });
	const before = await renders(page);
	const gain = view.getByRole('slider', { name: 'Step 2 gain' });
	await gain.focus();
	for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
	await expect(step.getByLabel('Gain')).toHaveValue('1.2');
	await expect.poll(() => gainOf(second)).toBeCloseTo(off * 1.2, 2);
	await expect(view.getByTestId('feel-source')).toContainText('edited');
	// It re-renders the loaded tune once it settles, in memory only (never into the cache).
	await expect.poll(() => renders(page), { timeout: 15_000 }).toBeGreaterThan(before);
	expect((await cachedRenderings(page)).some((k) => k.includes(';f'))).toBe(false);

	// A slider is a baseline the steps build on: the roll draws the new result, and the step's
	// own delta stays as it was.
	await options(view).getByLabel('Accent').fill('60');
	await expect.poll(() => gainOf(second)).toBeCloseTo((1 - 0.3 * 0.425) * 1.2, 2);
	await expect(step.getByLabel('Gain')).toHaveValue('1.2');
	await expect(options(view).getByLabel('Accent')).toHaveValue('60');

	// Dragging the start handle later moves only the step's offset; the sliders stay.
	const handle = view.getByRole('slider', { name: 'Step 2 start' });
	await handle.scrollIntoViewIfNeeded();
	const box = (await handle.boundingBox())!;
	const [hx, hy] = [box.x + box.width / 2, box.y + box.height / 2];
	await page.mouse.move(hx, hy);
	await page.mouse.down();
	await page.mouse.move(hx + 8, hy, { steps: 4 });
	await page.mouse.move(hx + 16, hy, { steps: 4 });
	await page.mouse.up();
	await expect
		.poll(async () => Number(await step.getByLabel('Start').inputValue()))
		.toBeGreaterThan(0);
	await expect(options(view).getByLabel('Accent')).toHaveValue('60');
	await expect(step.getByLabel('Gain')).toHaveValue('1.2');

	await shot(page, info, 'feel-view');
	await handle.scrollIntoViewIfNeeded();
	await shot(page, info, 'feel-roll');

	// The draft outlives the view: the bar says so.
	await view.getByRole('button', { name: 'Done' }).click();
	await expect(view).toBeHidden();
	await expect(bar.getByText('feel edited')).toBeVisible();
	await shot(page, info, 'feel-bar');

	// Loading another piece asks first; Keep editing cancels the load and reopens the view.
	await openPiece(page, info, 'Other tune');
	await clip(page, 'other-take').getByRole('button', { name: 'Play other-take' }).click();
	const prompt = page.getByRole('alertdialog', { name: 'Discard feel changes?' });
	await expect(prompt).toBeVisible();
	await shot(page, info, 'feel-prompt');
	await prompt.getByRole('button', { name: 'Keep editing' }).click();
	await expect(view).toBeVisible();
	await expect(bar.getByTestId('player-title')).toHaveText('thesession.org');

	// Save to a new tag: a profile just before the Reel's, and the piece gets the tag.
	await view.getByRole('button', { name: 'Save to…' }).click();
	const tag = view.getByRole('combobox', { name: 'Save to a tag’s profile' });
	await tag.fill('Lumpy');
	await tag.press('Enter');
	await expect(view.getByTestId('feel-source')).toHaveText(/From Lumpy/);
	await expect(view.getByTestId('feel-source')).not.toContainText('edited');
	await view.getByRole('button', { name: 'Done' }).click();
	// Saved: a saved draft is cached like any rendering.
	await expect
		.poll(() => cachedRenderings(page), { timeout: 15_000 })
		.toContainEqual(expect.stringMatching(/:he1,60,10;f[0-9a-f]{8}@1\.00$/));

	// Now another piece loads without asking.
	await clip(page, 'other-take').getByRole('button', { name: 'Play other-take' }).click();
	await expect(bar.getByTestId('player-title')).toHaveText('other-take');
	await expect(prompt).toBeHidden();

	// Cooley's plays with Lumpy now. Unsaved edits, then another piece: Discard.
	await openPiece(page, info, "Cooley's");
	await playCooleys(page);
	await bar.getByRole('button', { name: 'Feel' }).click();
	await expect(view.getByTestId('feel-source')).toHaveText(/From Lumpy/);
	await view.getByRole('button', { name: 'Next step' }).click();
	await expect(step.getByLabel('Gain')).toHaveValue('1.2');
	await options(view).getByLabel('Attack').fill('-40');
	await view.getByRole('button', { name: 'Done' }).click();
	await openPiece(page, info, 'Other tune');
	await clip(page, 'other-take').getByRole('button', { name: 'Play other-take' }).click();
	await prompt.getByRole('button', { name: 'Discard' }).click();
	await expect(bar.getByTestId('player-title')).toHaveText('other-take');

	// Settings lists the profiles; Edit opens the same view on one, with Save and Cancel. With no
	// tune to play, the roll uses the meter its steps were made for.
	await backToList(page, info);
	await page.getByRole('link', { name: 'Settings' }).click();
	const section = page.locator('section#synth');
	await expect(
		section.getByRole('list', { name: 'Profiles' }).getByTestId('profile').locator('.label')
	).toHaveText(['Old Time', 'Lumpy', 'Reel', 'Jig', 'Default']);
	const lumpy = section.getByRole('listitem', { name: 'Lumpy profile' });
	await expect(lumpy).toContainText('accent +60');
	await expect(lumpy).toContainText('steps edited');
	await shot(page, info, 'feel-settings');
	await section.getByRole('button', { name: 'Edit Lumpy', exact: true }).click();
	const edit = page.getByRole('dialog', { name: 'Lumpy profile' });
	await expect(edit.getByTestId('feel-source')).toHaveText(/Nothing playing/);
	await expect(edit.getByTestId('feel-meter')).toHaveText('4/4');
	await edit.getByRole('button', { name: 'Next step' }).click();
	await expect(edit.getByRole('group', { name: 'Step 2' }).getByLabel('Gain')).toHaveValue('1.2');
	// Cancel drops the changes…
	await options(edit).getByLabel('Accent').fill('0');
	await edit.getByRole('button', { name: 'Cancel' }).click();
	await expect(lumpy).toContainText('accent +60');
	// …Save keeps them.
	await section.getByRole('button', { name: 'Edit Lumpy', exact: true }).click();
	await options(edit).getByLabel('Times through').selectOption('3');
	await edit.getByRole('button', { name: 'Save' }).click();
	await expect(edit).toBeHidden();
	await expect(lumpy).toContainText('3×');
});

test('a jig profile’s roll is in 6/8, and its steps can be edited from the number fields', async ({
	page
}) => {
	await page.getByRole('link', { name: 'Settings' }).click();
	const section = page.locator('section#synth');
	await section.getByRole('button', { name: 'Edit Jig', exact: true }).click();
	const jig = page.getByRole('dialog', { name: 'Jig profile' });
	await expect(jig.getByTestId('feel-meter')).toHaveText('6/8');
	await expect(jig.getByTestId('feel-step')).toHaveCount(6);
	// The downbeat carries the attack macro (+10), quaver 4 (the middle of the bar) 0.7 of it,
	// the off-beat quavers none.
	await expect(jig.getByTestId('feel-step').nth(0)).toHaveAttribute('data-attack', '10');
	await expect(jig.getByTestId('feel-step').nth(1)).toHaveAttribute('data-attack', '0');
	await expect(jig.getByTestId('feel-step').nth(3)).toHaveAttribute('data-attack', '7');
	// The number fields edit the selected step from the keyboard too.
	const attack = jig.getByRole('group', { name: 'Step 1' }).getByLabel('Attack');
	await attack.fill('25');
	await attack.press('Tab');
	await expect(jig.getByTestId('feel-step').nth(0)).toHaveAttribute('data-attack', '35');
	await expect(jig.getByTestId('feel-source')).toContainText('edited');
	await jig.getByRole('button', { name: 'Save' }).click();
	await expect(section.getByRole('listitem', { name: 'Jig profile' })).toContainText(
		'steps edited'
	);
});
