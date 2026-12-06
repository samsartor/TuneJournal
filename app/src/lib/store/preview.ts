import { Repo, isValidAutomergeUrl, type DocHandle } from '@automerge/automerge-repo';
import { preview } from '#lib/build.ts';
import type { Library } from '#lib/domain/types.ts';
import { clearJournal, journalKey } from './journal.ts';
import {
	RelayAdapter,
	SYNC_URL,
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
import { readSharedSource, writeSharedSource } from './shared-source.ts';
import {
	cloneSource,
	followSourceAt,
	forgetSandbox,
	readSandboxes,
	recordSandbox,
	type FollowState
} from './sandbox.ts';

// Libraries in a PR preview build (lib/build.ts). Linking a preview to a real library must never
// write to it, so a preview only ever opens libraries it made itself: fresh ones, and sandbox
// copies of the libraries it was linked to (store/sandbox.ts). Those sources are only ever opened
// in a repo of their own (`sourceRepo`), with no storage, so they come from the relay alone and
// nothing on this device can be pushed into them: the main repo, which syncs this device's
// storage, never opens a source in a preview. Handles to sources stay in this module, which only
// reads them; everything else gets the copy. Outside previews, each export does exactly what it
// did before previews existed.
//
// The source a preview is linked to is also shared with every other preview (store/shared-source.ts),
// so a new preview copies it on its first start. Each preview still makes its own copy.

let sources: Repo | undefined;

/**
 * The repo sources are read through: in memory only, and connected to the same relay as the main
 * repo. It never stores anything, and nothing writes to the docs in it, so it only ever has what
 * the relay sent it.
 */
function sourceRepo(): Repo {
	if (!preview) throw new Error('Only a preview reads libraries through a source repo');
	if (!sources) {
		const relay = new RelayAdapter(SYNC_URL);
		sources = new Repo({ network: [relay] });
		addEventListener('offline', () => relay.disconnect());
		addEventListener('online', () => relay.reconnect());
	}
	return sources;
}

/** Finds the source library at `url` on the relay, leaving it exactly as found. */
function readSource(url: string, options?: FindOptions): Promise<DocHandle<Library>> {
	return locateLibrary(url, { ...options, repo: sourceRepo() });
}

/** The browser's cookie jar, for the source shared between previews. */
const cookies = () => ({ document, location });

/**
 * The real library another preview was linked to, if any: a new preview copies it on its first
 * start. Always `undefined` outside previews, which never read the cookie.
 */
export function sharedSource(): string | undefined {
	if (!preview) return undefined;
	const url = readSharedSource(cookies());
	return isValidAutomergeUrl(url) ? url : undefined;
}

/**
 * Why a new preview couldn't copy the library another preview was linked to. It's left as a load
 * error (with Try again, and a way out with `startFreshLibrary`), rather than falling back to a
 * fresh library that would then stick.
 */
export class SharedCopyError extends Error {
	constructor(cause: unknown) {
		super(
			`Couldn’t copy the library you linked in another preview. ${cause instanceof Error ? cause.message : String(cause)}`,
			{ cause }
		);
		this.name = 'SharedCopyError';
	}
}

/** Opens the library this device shows, as `openLibrary` does, or a preview's own library. */
export async function openActiveLibrary(): Promise<DocHandle<Library>> {
	if (!preview) return openLibrary();
	const stored = readStoredUrl();
	if (!isValidAutomergeUrl(stored)) {
		// Linked in another preview: copy the same library here.
		const shared = sharedSource();
		if (shared) {
			let copy: DocHandle<Library>;
			try {
				copy = await copyFrom(shared);
			} catch (e) {
				throw new SharedCopyError(e);
			}
			setActiveLibraryUrl(copy.url);
			return copy;
		}
		return startFreshLibrary();
	}
	// A library this preview made. If another preview has since been linked to a different library,
	// this keeps the copy it has (with its changes) rather than switch; Re-copy switches.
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

/** Starts an empty preview-only library, and makes it the one this preview opens. */
export async function startFreshLibrary(): Promise<DocHandle<Library>> {
	if (!preview) throw new Error('Only a preview starts a library of its own like this');
	// A fresh library is safe to edit: the preview's origin keeps it apart from production.
	const handle = await createLibrary();
	recordSandbox(browserStorage(), handle.url, null);
	await prepare(handle);
	return handle;
}

/**
 * Finds the library at `url` for linking this device to it: in production, the library itself
 * (`findLibrary`); in a preview, a prepared sandbox copy of it, unless it's one of the preview's
 * own libraries already. The caller switches to the returned handle.
 */
export async function joinLibrary(url: string, options?: FindOptions): Promise<DocHandle<Library>> {
	if (!preview || Object.hasOwn(readSandboxes(browserStorage()), url))
		return findLibrary(url, options);
	const copy = await copyFrom(url, options);
	// Every other preview picks this library up too.
	writeSharedSource(cookies(), url);
	return copy;
}

/** Copies the library at `url` into a new sandbox library, without writing to it. */
async function copyFrom(url: string, options?: FindOptions): Promise<DocHandle<Library>> {
	// From the relay, through the source repo; and no `prepare` on the source: journal replay and
	// migrations would be writes.
	const source = await readSource(url, options);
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

/** What Re-copy would copy, and why that one. */
export interface RecopySource {
	url: string;
	/**
	 * `linked`: the library last linked in any preview, which isn't the one this copy was made from
	 * (or the library is a fresh one). `own`: the library this copy was made from.
	 */
	kind: 'linked' | 'own';
	/** The library this copy was made from, if it's a copy. */
	own?: string;
}

/**
 * What Re-copy would copy to replace this preview's library at `url`: the library last linked in
 * any preview, else the one this copy was made from. `undefined` if there's nothing to copy, or
 * the library isn't one of this preview's own.
 */
export function recopySource(url: string | undefined): RecopySource | undefined {
	const own = sandboxSource(url);
	if (own === undefined) return undefined;
	const shared = sharedSource();
	if (shared && shared !== own) return { url: shared, kind: 'linked', own: own ?? undefined };
	return own ? { url: own, kind: 'own', own } : undefined;
}

/**
 * A fresh sandbox copy of `source`, to replace this preview's library at `url`. The caller says
 * which source (from `recopySource`), so what it confirmed is what gets copied.
 */
export async function recopy(url: string, source: string): Promise<DocHandle<Library>> {
	if (sandboxSource(url) === undefined) throw new Error('This library isn’t one of this preview’s');
	return copyFrom(source);
}

/** Drops a copy that's been replaced: it was only ever in this preview. */
export function discardCopy(handle: DocHandle<Library>) {
	forgetSandbox(browserStorage(), handle.url);
	clearJournal(browserStorage(), journalKey(handle.documentId));
	getRepo().delete(handle.documentId);
}

/**
 * While `copy` is the active library, keeps merging its source's new changes into it, as the relay
 * sends them to the source repo, and retries with backoff while the source can't be found.
 * `onState` hears how that's going (`FollowState`). A no-op for libraries that aren't copies.
 * Returns a function that stops.
 */
export function pullFromSource(
	copy: DocHandle<Library>,
	onState?: (state: FollowState) => void
): () => void {
	const source = sandboxSource(copy.url);
	if (!isValidAutomergeUrl(source)) return () => {};
	return followSourceAt((url, signal) => readSource(url, { signal }), source, copy, { onState });
}
