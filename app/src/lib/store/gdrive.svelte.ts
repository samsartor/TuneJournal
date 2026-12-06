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

	get #source(): GisTokenSource {
		this.#tokens ??= new GisTokenSource(this.config.clientId);
		return this.#tokens;
	}

	get client(): DriveClient {
		this.#client ??= new DriveClient(this.#source);
		return this.#client;
	}

	/** Reads whether this device connected Drive before. Browser only. */
	init() {
		this.connected = this.#source.connected;
	}

	async connect(): Promise<void> {
		await this.#source.token();
		this.connected = true;
	}

	disconnect() {
		this.#tokens?.disconnect();
		this.connected = false;
	}

	/** Opens the Picker. Asks for a token first if needed. */
	async pick(): Promise<PickedFile | undefined> {
		const token = await this.#source.token();
		this.connected = true;
		return pickAudio(this.config, token);
	}

	download(fileId: string): Promise<Blob> {
		return this.client.download(fileId);
	}

	async upload(file: Blob, name: string): Promise<UploadedFile> {
		const result = await this.client.upload(file, name);
		this.connected = true;
		return result;
	}
}

export const gdrive = new GDriveStore();
