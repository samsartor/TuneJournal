import * as Automerge from '@automerge/automerge';
import {
	NetworkAdapter,
	Repo,
	type DocHandle,
	type Message,
	type PeerId,
	type PeerMetadata
} from '@automerge/automerge-repo';
import { afterEach, describe, expect, it } from 'vitest';
import { emptyLibrary, migrate, SCHEMA_VERSION } from '#lib/domain/library.ts';
import type { Library } from '#lib/domain/types.ts';
import type { KeyValueStore } from './journal.ts';
import {
	SourcePuller,
	cloneSource,
	followSource,
	forgetSandbox,
	readSandboxes,
	recordSandbox
} from './sandbox.ts';

/** One end of an in-memory link between two repos: the relay, cut down to a wire. */
class Wire extends NetworkAdapter {
	other?: Wire;
	ready = false;
	isReady() {
		return this.ready;
	}
	whenReady() {
		return Promise.resolve();
	}
	connect(peerId: PeerId, peerMetadata?: PeerMetadata) {
		this.peerId = peerId;
		this.peerMetadata = peerMetadata;
		this.ready = true;
		this.introduce();
		this.other?.introduce();
	}
	introduce() {
		const other = this.other;
		if (!this.ready || !other?.ready || !other.peerId) return;
		this.emit('peer-candidate', { peerId: other.peerId, peerMetadata: other.peerMetadata ?? {} });
	}
	send(message: Message) {
		const other = this.other;
		if (other) queueMicrotask(() => other.emit('message', message));
	}
	disconnect() {
		this.ready = false;
	}
}

function wires(): [Wire, Wire] {
	const a = new Wire();
	const b = new Wire();
	a.other = b;
	b.other = a;
	return [a, b];
}

const repos: Repo[] = [];
function newRepo(network: NetworkAdapter[] = []) {
	const repo = new Repo({ network });
	repos.push(repo);
	return repo;
}
afterEach(async () => {
	await Promise.all(repos.splice(0).map((r) => r.shutdown()));
});

/** A library as an older app version left it: schema 1, before playback profiles. */
function legacyLibrary(): Library {
	const lib = emptyLibrary() as Partial<Library> & Library;
	lib.schemaVersion = 1;
	delete (lib.settings as Partial<Library['settings']>).playback;
	return lib;
}

function addPiece(handle: DocHandle<Library>, id: string, title: string) {
	handle.change((d) => {
		const piece = { id, title, kind: 'tune', tags: {}, favorite: false, clips: {}, practice: [] };
		(d.pieces as Record<string, unknown>)[id] = piece;
	});
}

const titles = (doc: Library) =>
	Object.values(doc.pieces)
		.map((p) => p.title)
		.sort();

/** Waits for a condition the repos reach asynchronously. */
async function until(check: () => boolean, ms = 2000) {
	const start = Date.now();
	while (!check()) {
		if (Date.now() - start > ms) throw new Error('Timed out');
		await new Promise((r) => setTimeout(r, 10));
	}
}

describe('the sandbox copy', () => {
	it('is a new doc that shares the source’s history and contents', () => {
		const repo = newRepo();
		const source = repo.create<Library>(emptyLibrary());
		addPiece(source, 'p1', 'The Kesh');
		const copy = cloneSource(repo, source);

		expect(copy.documentId).not.toBe(source.documentId);
		expect(titles(copy.doc())).toEqual(['The Kesh']);
		expect(Automerge.hasHeads(copy.doc(), Automerge.getHeads(source.doc()))).toBe(true);
	});

	it('pulls the source’s new changes, and never writes to the source', () => {
		const repo = newRepo();
		const source = repo.create<Library>(emptyLibrary());
		addPiece(source, 'p1', 'The Kesh');
		const copy = cloneSource(repo, source);
		const stop = followSource(source, copy);

		addPiece(source, 'p2', 'Drowsy Maggie');
		expect(titles(copy.doc())).toEqual(['Drowsy Maggie', 'The Kesh']);

		const sourceHeads = source.heads();
		addPiece(copy, 'p3', 'Cooley’s');
		copy.change((d) => {
			d.pieces['p1' as keyof Library['pieces']].title = 'The Kesh Jig';
		});
		expect(source.heads()).toEqual(sourceHeads);
		expect(titles(source.doc())).toEqual(['Drowsy Maggie', 'The Kesh']);

		// Concurrent edits on both sides merge in the copy.
		addPiece(source, 'p4', 'The Butterfly');
		expect(titles(copy.doc())).toEqual([
			'Cooley’s',
			'Drowsy Maggie',
			'The Butterfly',
			'The Kesh Jig'
		]);
		expect(titles(source.doc())).toEqual(['Drowsy Maggie', 'The Butterfly', 'The Kesh']);

		stop();
		addPiece(source, 'p5', 'Out on the Ocean');
		expect(titles(copy.doc())).not.toContain('Out on the Ocean');
	});

	it('only sends news: a pull with nothing new leaves the copy alone', () => {
		const repo = newRepo();
		const source = repo.create<Library>(emptyLibrary());
		const copy = cloneSource(repo, source);
		const puller = new SourcePuller(source, copy);

		expect(puller.pull()).toBe(false);
		addPiece(source, 'p1', 'The Kesh');
		expect(puller.pull()).toBe(true);
		const heads = copy.heads();
		expect(puller.pull()).toBe(false);
		expect(copy.heads()).toEqual(heads);
	});

	it('is migrated while the source isn’t, and still takes the source’s changes', () => {
		const repo = newRepo();
		const source = repo.create<Library>(legacyLibrary());
		addPiece(source, 'p1', 'The Kesh');
		const sourceHeads = source.heads();

		const copy = cloneSource(repo, source);
		copy.change((d) => migrate(d)); // what `prepare` does to the copy
		const stop = followSource(source, copy);

		expect(copy.doc().schemaVersion).toBe(SCHEMA_VERSION);
		expect(copy.doc().settings.playback).toBeDefined();
		expect(source.doc().schemaVersion).toBe(1);
		expect(source.doc().settings.playback).toBeUndefined();
		expect(source.heads()).toEqual(sourceHeads);

		// An old-version device keeps editing the source.
		addPiece(source, 'p2', 'Drowsy Maggie');
		expect(titles(copy.doc())).toEqual(['Drowsy Maggie', 'The Kesh']);
		expect(copy.doc().schemaVersion).toBe(SCHEMA_VERSION);
		expect(copy.doc().settings.playback).toBeDefined();

		// The copy needs no second migration: it's a no-op.
		const migrated = copy.heads();
		copy.change((d) => migrate(d));
		expect(copy.heads()).toEqual(migrated);

		// Later the real library is migrated too, concurrently with the copy's own migration.
		source.change((d) => migrate(d));
		expect(copy.doc().schemaVersion).toBe(SCHEMA_VERSION);
		expect(Object.keys(copy.doc().settings.playback?.profiles ?? {}).length).toBeGreaterThan(0);
		expect(titles(copy.doc())).toEqual(['Drowsy Maggie', 'The Kesh']);
		stop();
	});

	it('across two repos: the real library’s edits reach the copy, the copy’s never reach it', async () => {
		const [wireA, wireB] = wires();
		const production = newRepo([wireA]);
		const previewRepo = newRepo([wireB]);

		const real = production.create<Library>(emptyLibrary());
		addPiece(real, 'p1', 'The Kesh');

		// The preview finds the real library through the network, copies it and follows it.
		const source = await previewRepo.find<Library>(real.url);
		const copy = cloneSource(previewRepo, source);
		const stop = followSource(source, copy);
		expect(titles(copy.doc())).toEqual(['The Kesh']);

		addPiece(real, 'p2', 'Drowsy Maggie');
		await until(() => titles(copy.doc()).length === 2);

		const realHeads = real.heads();
		addPiece(copy, 'p3', 'Cooley’s');
		await new Promise((r) => setTimeout(r, 100));
		expect(real.heads()).toEqual(realHeads);
		expect(titles(real.doc())).toEqual(['Drowsy Maggie', 'The Kesh']);
		// Even with the copy on the same network (as on the relay), it's a separate document.
		const seen = await production.find<Library>(copy.url);
		expect(titles(seen.doc())).toContain('Cooley’s');
		await new Promise((r) => setTimeout(r, 100));
		expect(real.heads()).toEqual(realHeads);
		stop();
	});
});

class MemoryStore implements KeyValueStore {
	#data = new Map<string, string>();
	getItem(key: string) {
		return this.#data.get(key) ?? null;
	}
	setItem(key: string, value: string) {
		this.#data.set(key, value);
	}
	removeItem(key: string) {
		this.#data.delete(key);
	}
}

describe('the preview’s own libraries', () => {
	it('records copies with their source, and fresh libraries as null', () => {
		const store = new MemoryStore();
		expect(readSandboxes(store)).toEqual({});
		recordSandbox(store, 'automerge:copy', 'automerge:real');
		recordSandbox(store, 'automerge:fresh', null);
		expect(readSandboxes(store)).toEqual({
			'automerge:copy': 'automerge:real',
			'automerge:fresh': null
		});
		forgetSandbox(store, 'automerge:copy');
		expect(readSandboxes(store)).toEqual({ 'automerge:fresh': null });
	});

	it('survives missing or broken storage', () => {
		expect(readSandboxes(undefined)).toEqual({});
		const store = new MemoryStore();
		store.setItem('tunejournal.preview.libraries', 'not json');
		expect(readSandboxes(store)).toEqual({});
		store.setItem('tunejournal.preview.libraries', '[1]');
		expect(readSandboxes(store)).toEqual({});
	});
});
