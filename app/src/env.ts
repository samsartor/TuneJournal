import { defineEnvVars } from '@sveltejs/kit/env';

// Build-time public config, read from `.env` (see .env.example). Import from `$app/env/public`.
// Every value has a default in code; a non-blank env var overrides it, and a blank one is ignored.

const DEFAULT_SYNC_URL = 'wss://sync.automerge.org';

// TuneJournal's own Google Cloud project (spikes/README.md §1). These are public by design: they
// end up in the client bundle anyway. The API key is restricted to the Google Picker API and our
// origins, the OAuth client only works from its authorized JavaScript origins, and the project has
// no billing account. A fork can point at its own project with the env vars.
const DEFAULT_GOOGLE_CLIENT_ID =
	'1067155417168-uppikq8t47nemcjg30ajdvgkbqvtnsfu.apps.googleusercontent.com';
const DEFAULT_GOOGLE_API_KEY = 'AIzaSyAFn-bxN-a9yZqv1k9ssYI-vZYelmb1soU';
const DEFAULT_GOOGLE_APP_ID = '1067155417168';

const withDefault = (fallback: string) => (value: string | undefined) => value?.trim() || fallback;

export const variables = defineEnvVars({
	PUBLIC_SYNC_URL: {
		public: true,
		static: true,
		schema: (value) => {
			const url = value?.trim() || DEFAULT_SYNC_URL;
			if (!/^wss?:\/\//.test(url)) throw new Error('PUBLIC_SYNC_URL must be a ws:// or wss:// URL');
			return url;
		},
		description: 'WebSocket URL of the automerge-repo sync relay. Defaults to the public relay.'
	},
	PUBLIC_GOOGLE_CLIENT_ID: {
		public: true,
		static: true,
		schema: withDefault(DEFAULT_GOOGLE_CLIENT_ID),
		description: 'OAuth 2.0 web client ID for Google Identity Services. Defaults to TuneJournal’s.'
	},
	PUBLIC_GOOGLE_API_KEY: {
		public: true,
		static: true,
		schema: withDefault(DEFAULT_GOOGLE_API_KEY),
		description:
			'Browser API key, restricted to the Picker API and our origins. Defaults to TuneJournal’s.'
	},
	PUBLIC_GOOGLE_APP_ID: {
		public: true,
		static: true,
		schema: withDefault(DEFAULT_GOOGLE_APP_ID),
		description:
			'Google Cloud project number, which the Picker uses as the app ID. Defaults to TuneJournal’s.'
	}
});
