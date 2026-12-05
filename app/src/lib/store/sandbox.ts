import * as Automerge from '@automerge/automerge';
import type { DocHandle, Repo } from '@automerge/automerge-repo';
import type { KeyValueStore } from './journal.ts';

// The one-way copy behind preview builds (store/preview.ts). A preview never writes to the library
// it was linked to (the source): it clones it into a new doc (the copy) that shares its history,
// shows and edits the copy, and keeps merging the source's new changes into it. Sync runs per
// document id, so the copy's changes have no way back into the source.

/**
 * A new doc with the source's whole history under a new id. Nothing is written to the source, and
 * since they share history, the source's later changes merge into the copy as a CRDT.
 */
export function cloneSource<T>(repo: Repo, source: DocHandle<T>): DocHandle<T> {
	return repo.clone(source);
}

/** Merges changes from a source doc into its copy, only ever in that direction. */
export class SourcePuller<T> {
	/** The source heads the copy has had since the last pull, so the next one sends only news. */
	#pulled: Automerge.Heads = [];
	readonly source: DocHandle<T>;
	readonly copy: DocHandle<T>;

	constructor(source: DocHandle<T>, copy: DocHandle<T>) {
		this.source = source;
		this.copy = copy;
	}

	/** Brings the copy up to date with the source. Returns whether anything was new. */
	pull(): boolean {
		const doc = this.source.doc();
		const heads = Automerge.getHeads(doc);
		const news = !Automerge.hasHeads(this.copy.doc(), heads);
		if (news) {
			// `saveSince` only reads the source. (`Automerge.merge` would do too, but it freezes its
			// argument, which is the source handle's live doc.) Changes the copy already has are
			// skipped by `loadIncremental`, so the first pull of a session can send everything.
			const changes = Automerge.saveSince(doc, this.#pulled);
			this.copy.update((d) => Automerge.loadIncremental(d, changes));
		}
		this.#pulled = heads;
		return news;
	}
}

/** Pulls the source into the copy now and whenever it changes. Returns a function that stops. */
export function followSource<T>(source: DocHandle<T>, copy: DocHandle<T>): () => void {
	const puller = new SourcePuller(source, copy);
	const pull = () => puller.pull();
	pull();
	source.on('change', pull);
	return () => source.off('change', pull);
}

const SANDBOXES_KEY = 'tunejournal.preview.libraries';

/**
 * The libraries this preview made, by URL: a copy maps to its source's URL, and a fresh
 * preview-only library to `null`. Only these are ever opened for editing in a preview.
 */
export type Sandboxes = Record<string, string | null>;

export function readSandboxes(storage: KeyValueStore | undefined): Sandboxes {
	try {
		const value: unknown = JSON.parse(storage?.getItem(SANDBOXES_KEY) ?? '{}');
		return value && typeof value === 'object' && !Array.isArray(value) ? (value as Sandboxes) : {};
	} catch {
		return {};
	}
}

/** Remembers `url` as this preview's own library: a copy of `source`, or fresh if `null`. */
export function recordSandbox(
	storage: KeyValueStore | undefined,
	url: string,
	source: string | null
) {
	writeSandboxes(storage, { ...readSandboxes(storage), [url]: source });
}

export function forgetSandbox(storage: KeyValueStore | undefined, url: string) {
	const sandboxes = readSandboxes(storage);
	delete sandboxes[url];
	writeSandboxes(storage, sandboxes);
}

function writeSandboxes(storage: KeyValueStore | undefined, sandboxes: Sandboxes) {
	try {
		storage?.setItem(SANDBOXES_KEY, JSON.stringify(sandboxes));
	} catch (e) {
		console.warn('Could not remember the preview’s libraries', e);
	}
}
