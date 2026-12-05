import { isValidAutomergeUrl, type DocHandle } from '@automerge/automerge-repo';
import { preview } from '#lib/build.ts';
import type { Library } from '#lib/domain/types.ts';
import { clearJournal, journalKey } from './journal.ts';
import {
	browserStorage,
	createLibrary,
	findLibrary,
	getRepo,
	locateLibrary,
	openLibrary,
	prepare,
	readStoredUrl,
	setActiveLibraryUrl,
	type FindOptions
} from './repo.ts';
import {
	cloneSource,
	followSource,
	forgetSandbox,
	readSandboxes,
	recordSandbox
} from './sandbox.ts';

// Libraries in a PR preview build (lib/build.ts). Linking a preview to a real library must never
// write to it, so a preview only ever opens libraries it made itself: fresh ones, and sandbox
// copies of the libraries it was linked to (store/sandbox.ts). Handles to those sources stay in
// this module, which only reads them; everything else gets the copy. Outside previews, each export
// does exactly what it did before previews existed.

/** Opens the library this device shows, as `openLibrary` does, or a preview's own library. */
export async function openActiveLibrary(): Promise<DocHandle<Library>> {
	if (!preview) return openLibrary();
	const stored = readStoredUrl();
	if (!isValidAutomergeUrl(stored)) {
		// A fresh library is safe to edit: the preview's origin keeps it apart from production.
		const handle = await createLibrary();
		recordSandbox(browserStorage(), handle.url, null);
		await prepare(handle);
		return handle;
	}
	if (Object.hasOwn(readSandboxes(browserStorage()), stored)) {
		const handle = await getRepo().find<Library>(stored);
		await prepare(handle);
		return handle;
	}
	// Not one of ours: a library some earlier build of this preview linked to directly. Copy it
	// rather than write to it.
	const copy = await copyFrom(stored);
	setActiveLibraryUrl(copy.url);
	return copy;
}

/**
 * Finds the library at `url` for linking this device to it: in production, the library itself
 * (`findLibrary`); in a preview, a prepared sandbox copy of it, unless it's one of the preview's
 * own libraries already. The caller switches to the returned handle.
 */
export async function joinLibrary(url: string, options?: FindOptions): Promise<DocHandle<Library>> {
	if (!preview || Object.hasOwn(readSandboxes(browserStorage()), url))
		return findLibrary(url, options);
	return copyFrom(url, options);
}

/** Copies the library at `url` into a new sandbox library, without writing to it. */
async function copyFrom(url: string, options?: FindOptions): Promise<DocHandle<Library>> {
	// No `prepare` on the source: journal replay and migrations would be writes.
	const source = await locateLibrary(url, options);
	const repo = getRepo();
	const copy = cloneSource(repo, source);
	await repo.flush([copy.documentId]);
	recordSandbox(browserStorage(), copy.url, url);
	// The copy is ours, so it's migrated like any library. Migrations are idempotent and merge with
	// the same ones run elsewhere, so the source's later changes still merge in, migrated or not.
	await prepare(copy);
	return copy;
}

/**
 * Whether `url` is one of this preview's libraries: the URL of the library it's a copy of,
 * `null` for a fresh preview-only library, or `undefined` if the preview didn't make it.
 */
export function sandboxSource(url: string | undefined): string | null | undefined {
	if (!preview || !url) return undefined;
	return readSandboxes(browserStorage())[url];
}

/** A fresh sandbox copy of the source behind the copy at `url`, to replace it. */
export async function recopy(url: string): Promise<DocHandle<Library>> {
	const source = sandboxSource(url);
	if (!source) throw new Error('This library isn’t a copy of another one');
	return copyFrom(source);
}

/** Drops a copy that's been replaced: it was only ever in this preview. */
export function discardCopy(handle: DocHandle<Library>) {
	forgetSandbox(browserStorage(), handle.url);
	clearJournal(browserStorage(), journalKey(handle.documentId));
	getRepo().delete(handle.documentId);
}

/**
 * While `copy` is the active library, keeps merging its source's new changes into it, whether
 * they come from the relay or were already on this device. Returns a function that stops.
 */
export function pullFromSource(copy: DocHandle<Library>): () => void {
	const source = sandboxSource(copy.url);
	if (!isValidAutomergeUrl(source)) return () => {};
	let stopped = false;
	let stop = () => {};
	// The source is on this device since it was copied, and the relay sends it anything new.
	getRepo()
		.find<Library>(source)
		.then((handle) => {
			if (!stopped) stop = followSource(handle, copy);
		})
		.catch((e) => console.warn('Couldn’t open the library this preview copies from', e));
	return () => {
		stopped = true;
		stop();
	};
}
