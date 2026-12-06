// Google Drive (PLAN.md §7): GIS token client + Picker + Drive REST, all from the browser with the
// non-sensitive `drive.file` scope, so the app sees only files the user picks or the app creates.
// Configured by PUBLIC_GOOGLE_{CLIENT_ID,API_KEY,APP_ID} (src/env.ts), which default to
// TuneJournal's own Google Cloud project. Google's scripts load on first use only.
//
// The request builders and DriveClient are pure apart from `fetch` and a token source, so they're
// unit-tested with a mocked fetch. GisTokenSource and the Picker need a real browser and Google
// account, and are pending a manual test (spikes/README.md §1).

export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const DRIVE_API = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const APP_FOLDER = 'TuneJournal';

export const AUDIO_MIME_TYPES = [
	'audio/mp4',
	'audio/x-m4a',
	'audio/m4a',
	'audio/mpeg',
	'audio/ogg',
	'audio/opus',
	'audio/wav',
	'audio/x-wav',
	'audio/webm',
	'audio/aac',
	'audio/flac',
	'video/mp4'
];

export interface GoogleConfig {
	clientId: string;
	apiKey: string;
	appId: string;
}

/** The link stored on a Drive Source: opens the file in Drive. */
export { driveFileUrl } from '#lib/domain/providers.ts';

// Request builders

export interface DriveRequest {
	url: string;
	init: RequestInit;
}

export function downloadRequest(fileId: string): DriveRequest {
	return { url: `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, init: {} };
}

/** Drive query strings quote with single quotes and escape `\` and `'`. */
export function quoteQuery(value: string): string {
	return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/** Finds a folder by name: anywhere, or in `parent` when given. */
export function findFolderRequest(name = APP_FOLDER, parent?: string): DriveRequest {
	let q = `name = ${quoteQuery(name)} and mimeType = '${FOLDER_MIME}' and trashed = false`;
	if (parent) q += ` and ${quoteQuery(parent)} in parents`;
	return {
		url: `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,name)')}&spaces=drive`,
		init: {}
	};
}

export function createFolderRequest(name = APP_FOLDER, parent?: string): DriveRequest {
	const metadata: Record<string, unknown> = { name, mimeType: FOLDER_MIME };
	if (parent) metadata.parents = [parent];
	return {
		url: `${DRIVE_API}/files?fields=id`,
		init: {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(metadata)
		}
	};
}

/** One page of the files (not folders) in a folder, newest first. */
export function listFilesRequest(folderId: string, pageToken?: string): DriveRequest {
	const q = `${quoteQuery(folderId)} in parents and mimeType != '${FOLDER_MIME}' and trashed = false`;
	const params = new URLSearchParams({
		q,
		orderBy: 'createdTime desc',
		fields: 'nextPageToken,files(id,name,createdTime)',
		pageSize: '1000',
		spaces: 'drive'
	});
	if (pageToken) params.set('pageToken', pageToken);
	return { url: `${DRIVE_API}/files?${params}`, init: {} };
}

/** Deletes a file for good, skipping the trash. drive.file allows it for files the app created. */
export function deleteFileRequest(fileId: string): DriveRequest {
	return {
		url: `${DRIVE_API}/files/${encodeURIComponent(fileId)}`,
		init: { method: 'DELETE' }
	};
}

/** A multipart upload: JSON metadata, then the bytes. */
export function uploadRequest(folderId: string, file: Blob, name: string): DriveRequest {
	const body = new FormData();
	const metadata: Record<string, unknown> = { name, parents: [folderId] };
	if (file.type) metadata.mimeType = file.type;
	body.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
	body.append('file', file);
	return {
		url: `${DRIVE_UPLOAD}/files?uploadType=multipart&fields=${encodeURIComponent('id,name,mimeType,webViewLink')}`,
		init: { method: 'POST', body }
	};
}

// Client

export class DriveError extends Error {
	constructor(
		readonly status: number,
		message: string
	) {
		super(message);
		this.name = 'DriveError';
	}
}

export interface TokenSource {
	/**
	 * A valid access token. `renew` asks for a new one even if a cached token hasn't expired,
	 * e.g. after Drive answered 401. May open Google's popup.
	 */
	token(options?: { renew?: boolean }): Promise<string>;
}

/** Thrown by `silentTokens` when a token would need Google's popup. */
export class TokenNeededError extends Error {
	constructor() {
		super('Google Drive needs you to sign in again');
		this.name = 'TokenNeededError';
	}
}

/**
 * A token source for work nobody clicked for, like a scheduled backup: it hands out the cached
 * token, and fails with `TokenNeededError` rather than ask Google, since outside a click the
 * browser may block the popup (or it appears out of nowhere).
 */
export function silentTokens(
	source: TokenSource & { readonly hasValidToken: boolean }
): TokenSource {
	return {
		token: async ({ renew = false } = {}) => {
			if (renew || !source.hasValidToken) throw new TokenNeededError();
			return source.token();
		}
	};
}

export interface ListedFile {
	id: string;
	name: string;
	/** RFC 3339, e.g. `2026-12-06T10:00:00.000Z`. */
	createdTime: string;
}

export interface UploadedFile {
	id: string;
	name: string;
	mimeType?: string;
	webViewLink?: string;
}

export class DriveClient {
	/** Folder ids by `parent/name`, so each is looked up once. */
	#folders = new Map<string, Promise<string>>();

	constructor(
		private readonly tokens: TokenSource,
		private readonly fetcher: typeof fetch = (...args) => fetch(...args)
	) {}

	/** Sends a request with the bearer token; on 401 gets a fresh token and tries once more. */
	async send({ url, init }: DriveRequest): Promise<Response> {
		let renew = false;
		for (;;) {
			const token = await this.tokens.token({ renew });
			const res = await this.fetcher(url, {
				...init,
				headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` }
			});
			if (res.ok) return res;
			if (res.status === 401 && !renew) {
				renew = true;
				continue;
			}
			let detail = res.statusText;
			try {
				const body = (await res.json()) as { error?: { message?: string } };
				detail = body.error?.message ?? detail;
			} catch {
				// Not JSON; the status text will do.
			}
			throw new DriveError(res.status, `Google Drive: ${res.status} ${detail}`);
		}
	}

	async download(fileId: string): Promise<Blob> {
		return (await this.send(downloadRequest(fileId))).blob();
	}

	/**
	 * The app's `TuneJournal/` folder, or a folder `name` in `parent`, created on first use.
	 * drive.file sees only folders we made.
	 */
	ensureFolder(name = APP_FOLDER, parent?: string): Promise<string> {
		const key = `${parent ?? ''}/${name}`;
		let folder = this.#folders.get(key);
		if (!folder) {
			folder = (async () => {
				const list = (await (await this.send(findFolderRequest(name, parent))).json()) as {
					files?: { id: string }[];
				};
				if (list.files?.[0]) return list.files[0].id;
				const created = (await (await this.send(createFolderRequest(name, parent))).json()) as {
					id: string;
				};
				return created.id;
			})();
			this.#folders.set(key, folder);
			// A failure shouldn't stick.
			folder.catch(() => this.#folders.delete(key));
		}
		return folder;
	}

	/** Uploads into `folder`, or the app's folder by default. */
	async upload(file: Blob, name: string, folder?: string): Promise<UploadedFile> {
		folder ??= await this.ensureFolder();
		return (await this.send(uploadRequest(folder, file, name))).json() as Promise<UploadedFile>;
	}

	/** Every file in a folder, newest first. */
	async listFiles(folderId: string): Promise<ListedFile[]> {
		const files: ListedFile[] = [];
		let pageToken: string | undefined;
		do {
			const page = (await (await this.send(listFilesRequest(folderId, pageToken))).json()) as {
				files?: ListedFile[];
				nextPageToken?: string;
			};
			files.push(...(page.files ?? []));
			pageToken = page.nextPageToken;
		} while (pageToken);
		return files;
	}

	async delete(fileId: string): Promise<void> {
		await this.send(deleteFileRequest(fileId));
	}
}

// Browser-only: Google Identity Services and the Picker

/* eslint-disable @typescript-eslint/no-explicit-any */
const g = () => globalThis as any;
/* eslint-enable @typescript-eslint/no-explicit-any */

const scripts = new Map<string, Promise<void>>();

function loadScript(src: string): Promise<void> {
	let p = scripts.get(src);
	if (!p) {
		p = new Promise((resolve, reject) => {
			const s = document.createElement('script');
			s.src = src;
			s.async = true;
			s.onload = () => resolve();
			s.onerror = () => {
				scripts.delete(src);
				reject(new Error(`Couldn’t load ${src}`));
			};
			document.head.append(s);
		});
		scripts.set(src, p);
	}
	return p;
}

export function loadGis(): Promise<void> {
	return loadScript('https://accounts.google.com/gsi/client');
}

export async function loadPicker(): Promise<void> {
	await loadScript('https://apis.google.com/js/api.js');
	await new Promise<void>((resolve, reject) =>
		g().gapi.load('picker', { callback: resolve, onerror: reject })
	);
}

interface StoredToken {
	token: string;
	expiresAt: number;
	/** The OAuth client the token was issued to; a token for another client is ignored. */
	clientId?: string;
}

const TOKEN_KEY = 'tunejournal.gdrive.token';
const CONSENT_KEY = 'tunejournal.gdrive.connected';
/** Treat a token as expired a minute early, so it doesn't lapse mid-request. */
const EXPIRY_MARGIN_MS = 60_000;

function readJson<T>(storage: Storage | undefined, key: string): T | undefined {
	try {
		const raw = storage?.getItem(key);
		return raw ? (JSON.parse(raw) as T) : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Access tokens from the GIS token client. Tokens last about an hour and are kept in
 * sessionStorage, so a reload doesn't need a new one. Whether the user has connected Drive on this
 * device is remembered in localStorage; a later token request then asks without the consent
 * screen. Both are tied to the client ID, so a build with a different Google project starts over. Requests should start from a click, or the browser may block Google's popup.
 */
export class GisTokenSource implements TokenSource {
	#cached?: StoredToken;

	constructor(
		readonly clientId: string,
		private readonly now: () => number = Date.now
	) {
		const stored = readJson<StoredToken>(globalThis.sessionStorage, TOKEN_KEY);
		if (stored?.clientId === clientId) this.#cached = stored;
	}

	get connected(): boolean {
		try {
			return globalThis.localStorage?.getItem(CONSENT_KEY) === this.clientId;
		} catch {
			return false;
		}
	}

	get hasValidToken(): boolean {
		return !!this.#cached && this.#cached.expiresAt - EXPIRY_MARGIN_MS > this.now();
	}

	async token({ renew = false }: { renew?: boolean } = {}): Promise<string> {
		if (!renew && this.hasValidToken) return this.#cached!.token;
		await loadGis();
		const fresh = await new Promise<StoredToken>((resolve, reject) => {
			const client = g().google.accounts.oauth2.initTokenClient({
				client_id: this.clientId,
				scope: DRIVE_FILE_SCOPE,
				callback: (r: {
					access_token?: string;
					expires_in?: number;
					error?: string;
					error_description?: string;
				}) => {
					if (r.error || !r.access_token)
						reject(new Error(r.error_description ?? r.error ?? 'No token'));
					else
						resolve({
							token: r.access_token,
							expiresAt: this.now() + (r.expires_in ?? 3600) * 1000,
							clientId: this.clientId
						});
				},
				error_callback: (e: { type: string; message?: string }) =>
					reject(
						new Error(
							e.type === 'popup_closed' ? 'Google sign-in was closed' : (e.message ?? e.type)
						)
					)
			});
			client.requestAccessToken({ prompt: this.connected ? '' : 'consent' });
		});
		this.#cached = fresh;
		try {
			globalThis.sessionStorage?.setItem(TOKEN_KEY, JSON.stringify(fresh));
			globalThis.localStorage?.setItem(CONSENT_KEY, this.clientId);
		} catch {
			// Only a convenience.
		}
		return fresh.token;
	}

	/** Forgets the token and the connection on this device, and revokes the token. */
	disconnect() {
		const token = this.#cached?.token;
		this.#cached = undefined;
		try {
			globalThis.sessionStorage?.removeItem(TOKEN_KEY);
			globalThis.localStorage?.removeItem(CONSENT_KEY);
		} catch {
			// Nothing to forget.
		}
		if (token) g().google?.accounts?.oauth2?.revoke?.(token, () => {});
	}
}

export interface PickedFile {
	id: string;
	name: string;
	mimeType: string;
	sizeBytes?: number;
	durationSec?: number;
}

/** Opens the Picker on audio files. Resolves undefined when cancelled. */
export async function pickAudio(
	config: GoogleConfig,
	token: string
): Promise<PickedFile | undefined> {
	await loadPicker();
	const picker = g().google.picker;
	return new Promise((resolve) => {
		const view = new picker.DocsView(picker.ViewId.DOCS)
			.setMimeTypes(AUDIO_MIME_TYPES.join(','))
			.setIncludeFolders(true);
		new picker.PickerBuilder()
			.addView(view)
			.setOAuthToken(token)
			.setDeveloperKey(config.apiKey)
			// Picking a file grants drive.file access to it, scoped to this Cloud project.
			.setAppId(config.appId)
			.setCallback((r: { action: string; docs?: (PickedFile & { duration?: number })[] }) => {
				if (r.action === picker.Action.PICKED) {
					const doc = r.docs?.[0];
					resolve(
						doc && {
							id: doc.id,
							name: doc.name,
							mimeType: doc.mimeType,
							sizeBytes: doc.sizeBytes,
							// The Picker reports media duration in seconds for some files.
							durationSec: typeof doc.duration === 'number' ? doc.duration : undefined
						}
					);
				} else if (r.action === picker.Action.CANCEL) resolve(undefined);
			})
			.build()
			.setVisible(true);
	});
}
