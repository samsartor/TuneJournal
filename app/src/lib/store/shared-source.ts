// The library a PR preview was last linked to, shared with every other preview through a cookie.
// Each preview is its own origin (`<branch>-tunejournal.<account>.workers.dev`, and one per
// deployment), so localStorage and IndexedDB can't carry it; a cookie on the parent domain can.
// Only the *source* library's URL is shared: each preview still clones its own sandbox copy into
// its own IndexedDB (store/preview.ts), so branches never touch each other's copy. Only preview
// builds read or write this cookie.

export const SHARED_SOURCE_COOKIE = 'tunejournal_preview_source';

/** A year: the link should outlive any one PR. */
const MAX_AGE_S = 365 * 24 * 60 * 60;

/** Just the parts of `document` and `location` the cookie needs, so tests can stand them in. */
export interface CookieEnv {
	document: { cookie: string };
	location: { hostname: string; protocol: string };
}

/**
 * The domain to scope the cookie to, or `undefined` for a host-only cookie. On `*.workers.dev`,
 * that's the account's subdomain (the last three labels, e.g. `cap-bf4.workers.dev`): `workers.dev`
 * is on the Public Suffix List, so the account subdomain is the widest domain a cookie may name, and
 * it covers every preview of every worker on the account. Anywhere else (localhost in dev and e2e,
 * which browsers share across ports), the cookie stays on the host.
 */
export function sharedCookieDomain(hostname: string): string | undefined {
	const labels = hostname.toLowerCase().replace(/\.$/, '').split('.');
	const n = labels.length;
	if (n < 3 || labels[n - 2] !== 'workers' || labels[n - 1] !== 'dev') return undefined;
	if (labels.some((label) => !label)) return undefined;
	return labels.slice(-3).join('.');
}

/** The source library URL another preview was linked to, if any. */
export function readSharedSource(env: CookieEnv): string | undefined {
	try {
		for (const part of env.document.cookie.split(';')) {
			const eq = part.indexOf('=');
			if (eq < 0 || part.slice(0, eq).trim() !== SHARED_SOURCE_COOKIE) continue;
			const value = decodeURIComponent(part.slice(eq + 1).trim());
			return value || undefined;
		}
	} catch (e) {
		console.warn('Could not read the shared preview library', e);
	}
	return undefined;
}

/** Shares `url`, the real library this preview was linked to, with every other preview. */
export function writeSharedSource(env: CookieEnv, url: string) {
	const attributes = [
		`${SHARED_SOURCE_COOKIE}=${encodeURIComponent(url)}`,
		'Path=/',
		`Max-Age=${MAX_AGE_S}`,
		'SameSite=Lax'
	];
	const domain = sharedCookieDomain(env.location.hostname);
	if (domain) attributes.push(`Domain=${domain}`);
	if (env.location.protocol === 'https:') attributes.push('Secure');
	try {
		env.document.cookie = attributes.join('; ');
	} catch (e) {
		console.warn('Could not share the preview library', e);
	}
}
