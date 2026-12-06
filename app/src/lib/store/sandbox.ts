import * as Automerge from '@automerge/automerge';
import type { DocHandle, Repo } from '@automerge/automerge-repo';
import type { KeyValueStore } from './journal.ts';

// The one-way copy behind preview builds (store/preview.ts). A preview never writes to the library
// it was linked to (the source): it clones it into a new doc (the copy) that shares its history,
// shows and edits the copy, and keeps merging the source's new changes into it. Sync runs per
// document id, so the copy's changes have no way back into the source.
//
// The source itself is only ever opened in a repo of its own, with no storage, that reads it from
// the relay (`SourceReader`). Whatever this device has stored under the source's id (say, edits an
// older build made to it directly and never synced) stays where it is: the repo that syncs this
// device's storage with the relay never opens the source, so it can't upload any of it.

/** Opens a source library read-only, from the relay. */
export type SourceReader<T> = (url: string, signal?: AbortSignal) => Promise<DocHandle<T>>;

/**
 * A new doc in `repo` with the source's whole history under a new id. Nothing is written to the
 * source, and since they share history, the source's later changes merge into the copy as a CRDT.
 * The source may live in another repo.
 */
export function cloneSource<T>(repo: Repo, source: DocHandle<T>): DocHandle<T> {
	// `import` without a document id makes a new doc.
	return repo.import<T>(Automerge.save(source.doc()));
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

/**
 * Pulls the source into the copy now and whenever the source's heads change. A pull that fails is
 * logged, and the next change tries again. `onPull` hears whether each pull left the copy up to
 * date with the source. Returns a function that stops.
 */
export function followSource<T>(
	source: DocHandle<T>,
	copy: DocHandle<T>,
	onPull?: (upToDate: boolean) => void
): () => void {
	const puller = new SourcePuller(source, copy);
	const pull = () => {
		try {
			puller.pull();
			onPull?.(true);
		} catch (e) {
			console.warn('Couldn’t bring the preview’s copy up to date with its library', e);
			onPull?.(false);
		}
	};
	pull();
	source.on('heads-changed', pull);
	return () => source.off('heads-changed', pull);
}

/**
 * How a copy is keeping up with its source: still looking for it, following it (and up to date),
 * found but the last pull failed, or not found (and trying again later).
 */
export type FollowState = 'finding' | 'following' | 'paused' | 'unreachable';

export interface FollowOptions {
	/** Hears every change of state. */
	onState?: (state: FollowState) => void;
	/** How long to wait before the `attempt`th retry (from 1) after the source wasn't found. */
	backoffMs?: (attempt: number) => number;
}

const defaultBackoff = (attempt: number) => Math.min(60_000, 2_000 * 2 ** (attempt - 1));

/**
 * Finds the source with `read` and follows it into `copy` (`followSource`). If it can't be found,
 * tries again with backoff until it is, or until stopped. Returns a function that stops.
 */
export function followSourceAt<T>(
	read: SourceReader<T>,
	url: string,
	copy: DocHandle<T>,
	{ onState, backoffMs = defaultBackoff }: FollowOptions = {}
): () => void {
	const ctrl = new AbortController();
	let unfollow = () => {};
	let timer: ReturnType<typeof setTimeout> | undefined;
	let state: FollowState | undefined;
	const set = (next: FollowState) => {
		if (ctrl.signal.aborted || next === state) return;
		state = next;
		onState?.(next);
	};

	const attempt = (n: number) => {
		read(url, ctrl.signal).then(
			(source) => {
				if (ctrl.signal.aborted) return;
				unfollow = followSource(source, copy, (upToDate) => set(upToDate ? 'following' : 'paused'));
			},
			(e) => {
				if (ctrl.signal.aborted) return;
				console.warn('Couldn’t open the library this preview copies from', e);
				set('unreachable');
				timer = setTimeout(() => attempt(n + 1), backoffMs(n));
			}
		);
	};
	set('finding');
	attempt(1);

	return () => {
		ctrl.abort();
		clearTimeout(timer);
		unfollow();
	};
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
