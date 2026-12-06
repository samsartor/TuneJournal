// Google Drive for the UI. The Google Cloud settings (OAuth client ID, API key, project number) are
// the PUBLIC_GOOGLE_* values baked in at build time (src/env.ts), which default to TuneJournal's own
// project. "Connected" means the user granted drive.file on this device once; tokens are
// re-requested (usually without a consent screen) when they expire.

import {
	PUBLIC_GOOGLE_API_KEY,
	PUBLIC_GOOGLE_APP_ID,
	PUBLIC_GOOGLE_CLIENT_ID
} from '$app/env/public';
import {
	DriveClient,
	GisTokenSource,
	pickAudio,
	silentTokens,
	type GoogleConfig,
	type PickedFile,
	type UploadedFile
} from '#lib/integrations/gdrive.ts';

const GOOGLE_CONFIG: GoogleConfig = {
	clientId: PUBLIC_GOOGLE_CLIENT_ID,
	apiKey: PUBLIC_GOOGLE_API_KEY,
	appId: PUBLIC_GOOGLE_APP_ID
};

class GDriveStore {
	readonly config = GOOGLE_CONFIG;
	connected = $state(false);

	#tokens?: GisTokenSource;
	#client?: DriveClient;
	#silent?: DriveClient;
	#tokenListeners = new Set<() => void>();

	get #source(): GisTokenSource {
		this.#tokens ??= new GisTokenSource(this.config.clientId);
		return this.#tokens;
	}

	get client(): DriveClient {
		this.#client ??= new DriveClient(this.#source);
		return this.#client;
	}

	/**
	 * A client that never opens Google's popup, for work nobody clicked for (store/backup.svelte.ts):
	 * without a cached token its requests fail with `TokenNeededError`.
	 */
	get silentClient(): DriveClient {
		this.#silent ??= new DriveClient(silentTokens(this.#source));
		return this.#silent;
	}

	/** Whether there's a token to use without asking Google, i.e. without a popup. */
	get hasToken(): boolean {
		return this.#source.hasValidToken;
	}

	/** Calls `listener` whenever a click got a token, so waiting work can use it. Returns an unsubscribe. */
	onToken(listener: () => void): () => void {
		this.#tokenListeners.add(listener);
		return () => this.#tokenListeners.delete(listener);
	}

	#gotToken() {
		this.connected = true;
		for (const listener of this.#tokenListeners) listener();
	}

	/** Reads whether this device connected Drive before. Browser only. */
	init() {
		this.connected = this.#source.connected;
	}

	async connect(): Promise<void> {
		await this.#source.token();
		this.#gotToken();
	}

	disconnect() {
		this.#tokens?.disconnect();
		this.connected = false;
	}

	/** Opens the Picker. Asks for a token first if needed. */
	async pick(): Promise<PickedFile | undefined> {
		const token = await this.#source.token();
		this.#gotToken();
		return pickAudio(this.config, token);
	}

	download(fileId: string): Promise<Blob> {
		return this.client.download(fileId);
	}

	async upload(file: Blob, name: string): Promise<UploadedFile> {
		const result = await this.client.upload(file, name);
		this.#gotToken();
		return result;
	}
}

export const gdrive = new GDriveStore();
