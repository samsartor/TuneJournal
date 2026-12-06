import { describe, expect, it } from 'vitest';
import {
	SHARED_SOURCE_COOKIE,
	readSharedSource,
	sharedCookieDomain,
	writeSharedSource,
	type CookieEnv
} from './shared-source.ts';

const URL_A = 'automerge:4NMNnkMhL8jXrdJ9jamS58PAVdXu';
const URL_B = 'automerge:2j9knpCseyhnK8izDmLpGP5WMdZQ';

/** A stand-in `document.cookie` that records what was set, like a browser's jar for one host. */
function env(hostname: string, protocol = 'https:', jar = ''): CookieEnv & { written: string[] } {
	const written: string[] = [];
	return {
		written,
		location: { hostname, protocol },
		document: {
			get cookie() {
				return jar;
			},
			set cookie(value: string) {
				written.push(value);
				const pair = value.split(';')[0];
				const name = pair.slice(0, pair.indexOf('='));
				const others = jar
					.split(';')
					.map((p) => p.trim())
					.filter((p) => p && !p.startsWith(`${name}=`));
				jar = [...others, pair].join('; ');
			}
		}
	};
}

describe('sharedCookieDomain', () => {
	it('is the account subdomain on workers.dev, from either kind of preview URL', () => {
		expect(sharedCookieDomain('my-branch-tunejournal.cap-bf4.workers.dev')).toBe(
			'cap-bf4.workers.dev'
		);
		expect(sharedCookieDomain('8f3a2c1d-tunejournal.cap-bf4.workers.dev')).toBe(
			'cap-bf4.workers.dev'
		);
		expect(sharedCookieDomain('tunejournal.other-acct.workers.dev')).toBe('other-acct.workers.dev');
		expect(sharedCookieDomain('a.b.acct.workers.dev')).toBe('acct.workers.dev');
	});

	it('ignores case and a trailing dot', () => {
		expect(sharedCookieDomain('Branch-TuneJournal.CAP-BF4.Workers.Dev.')).toBe(
			'cap-bf4.workers.dev'
		);
	});

	it('never names the public suffix itself', () => {
		expect(sharedCookieDomain('workers.dev')).toBeUndefined();
		expect(sharedCookieDomain('dev')).toBeUndefined();
	});

	it('is host-only everywhere else', () => {
		expect(sharedCookieDomain('localhost')).toBeUndefined();
		expect(sharedCookieDomain('127.0.0.1')).toBeUndefined();
		expect(sharedCookieDomain('tunejournal.samsartor.com')).toBeUndefined();
		expect(sharedCookieDomain('workers.dev.example.com')).toBeUndefined();
		expect(sharedCookieDomain('notworkers.dev')).toBeUndefined();
	});
});

describe('shared source cookie', () => {
	it('reads nothing from an empty or unrelated jar', () => {
		expect(readSharedSource(env('localhost', 'http:'))).toBeUndefined();
		expect(readSharedSource(env('localhost', 'http:', 'a=1; theme=dark'))).toBeUndefined();
		expect(readSharedSource(env('localhost', 'http:', `${SHARED_SOURCE_COOKIE}=`))).toBeUndefined();
	});

	it('writes a year-long, Lax, parent-domain, Secure cookie on a workers.dev preview', () => {
		const e = env('my-branch-tunejournal.cap-bf4.workers.dev');
		writeSharedSource(e, URL_A);
		expect(e.written).toHaveLength(1);
		const attrs = e.written[0].split('; ');
		expect(attrs[0]).toBe(`${SHARED_SOURCE_COOKIE}=${encodeURIComponent(URL_A)}`);
		expect(attrs).toEqual(
			expect.arrayContaining([
				'Path=/',
				'Max-Age=31536000',
				'SameSite=Lax',
				'Domain=cap-bf4.workers.dev',
				'Secure'
			])
		);
	});

	it('writes a host-only, non-Secure cookie on plain-http localhost', () => {
		const e = env('localhost', 'http:');
		writeSharedSource(e, URL_A);
		expect(e.written[0]).not.toMatch(/Domain=/);
		expect(e.written[0]).not.toMatch(/Secure/);
		expect(e.written[0]).toMatch(/SameSite=Lax/);
	});

	it('reads back what it wrote, and the latest link wins', () => {
		const e = env('localhost', 'http:', 'theme=dark');
		writeSharedSource(e, URL_A);
		expect(readSharedSource(e)).toBe(URL_A);
		writeSharedSource(e, URL_B);
		expect(readSharedSource(e)).toBe(URL_B);
		expect(e.document.cookie).toContain('theme=dark');
	});

	it('survives a document whose cookies throw (sandboxed iframes)', () => {
		const broken: CookieEnv = {
			location: { hostname: 'localhost', protocol: 'http:' },
			document: {
				get cookie(): string {
					throw new DOMException('denied', 'SecurityError');
				},
				set cookie(_: string) {
					throw new DOMException('denied', 'SecurityError');
				}
			}
		};
		expect(readSharedSource(broken)).toBeUndefined();
		expect(() => writeSharedSource(broken, URL_A)).not.toThrow();
	});
});
