import { describe, expect, it, vi } from 'vitest';
import {
	APP_FOLDER,
	DriveClient,
	DriveError,
	FOLDER_MIME,
	TokenNeededError,
	createFolderRequest,
	deleteFileRequest,
	downloadRequest,
	driveFileUrl,
	findFolderRequest,
	listFilesRequest,
	quoteQuery,
	silentTokens,
	uploadRequest,
	type TokenSource
} from './gdrive';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function tokens(): TokenSource & { calls: boolean[] } {
	let n = 0;
	const calls: boolean[] = [];
	return {
		calls,
		token: async ({ renew = false } = {}) => {
			calls.push(renew);
			if (renew || n === 0) n++;
			return `t${n}`;
		}
	};
}

const auth = (init: RequestInit | undefined) =>
	(init?.headers as Record<string, string>).Authorization;

describe('request building', () => {
	it('download uses alt=media', () => {
		expect(downloadRequest('a/b').url).toBe(
			'https://www.googleapis.com/drive/v3/files/a%2Fb?alt=media'
		);
		expect(driveFileUrl('F1')).toBe('https://drive.google.com/file/d/F1/view');
	});

	it('folder lookup quotes the name', () => {
		expect(quoteQuery("it's")).toBe("'it\\'s'");
		const url = new URL(findFolderRequest().url);
		expect(url.searchParams.get('q')).toBe(
			`name = 'TuneJournal' and mimeType = '${FOLDER_MIME}' and trashed = false`
		);
		expect(url.searchParams.get('fields')).toBe('files(id,name)');
		const create = createFolderRequest();
		expect(create.init.method).toBe('POST');
		expect(JSON.parse(create.init.body as string)).toEqual({
			name: APP_FOLDER,
			mimeType: FOLDER_MIME
		});
	});

	it('folders can be looked up and made inside another', () => {
		const url = new URL(findFolderRequest('Backups', 'APP').url);
		expect(url.searchParams.get('q')).toBe(
			`name = 'Backups' and mimeType = '${FOLDER_MIME}' and trashed = false and 'APP' in parents`
		);
		expect(JSON.parse(createFolderRequest('Backups', 'APP').init.body as string)).toEqual({
			name: 'Backups',
			mimeType: FOLDER_MIME,
			parents: ['APP']
		});
	});

	it('lists a folder’s files newest first, page by page', () => {
		const url = new URL(listFilesRequest('F').url);
		expect(url.pathname).toBe('/drive/v3/files');
		expect(url.searchParams.get('q')).toBe(
			`'F' in parents and mimeType != '${FOLDER_MIME}' and trashed = false`
		);
		expect(url.searchParams.get('orderBy')).toBe('createdTime desc');
		expect(url.searchParams.get('fields')).toBe('nextPageToken,files(id,name,createdTime)');
		expect(url.searchParams.has('pageToken')).toBe(false);
		expect(new URL(listFilesRequest('F', 'P2').url).searchParams.get('pageToken')).toBe('P2');
	});

	it('deletes by id', () => {
		const { url, init } = deleteFileRequest('a/b');
		expect(url).toBe('https://www.googleapis.com/drive/v3/files/a%2Fb');
		expect(init.method).toBe('DELETE');
	});

	it('upload is multipart with metadata first', async () => {
		const file = new Blob(['abc'], { type: 'audio/mp4' });
		const { url, init } = uploadRequest('FOLDER', file, 'take.m4a');
		expect(url).toMatch(
			/^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?uploadType=multipart/
		);
		const form = init.body as FormData;
		expect([...form.keys()]).toEqual(['metadata', 'file']);
		const metadata = JSON.parse(await (form.get('metadata') as Blob).text());
		expect(metadata).toEqual({ name: 'take.m4a', parents: ['FOLDER'], mimeType: 'audio/mp4' });
		expect(await (form.get('file') as Blob).text()).toBe('abc');
	});
});

describe('DriveClient', () => {
	it('downloads with the bearer token', async () => {
		const fetcher = vi.fn<typeof fetch>(async () => new Response(new Blob(['audio'])));
		const client = new DriveClient(tokens(), fetcher);
		const blob = await client.download('F1');
		expect(await blob.text()).toBe('audio');
		expect(fetcher.mock.calls[0][0]).toBe(downloadRequest('F1').url);
		expect(auth(fetcher.mock.calls[0][1])).toBe('Bearer t1');
	});

	it('re-authenticates once when the token has expired', async () => {
		const t = tokens();
		const fetcher = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(json({ error: { message: 'Invalid Credentials' } }, 401))
			.mockResolvedValueOnce(new Response('ok'));
		const client = new DriveClient(t, fetcher);
		await client.download('F1');
		expect(t.calls).toEqual([false, true]);
		expect(auth(fetcher.mock.calls[1][1])).toBe('Bearer t2');
	});

	it('gives up after a second 401, and reports other errors', async () => {
		const fetcher = vi.fn<typeof fetch>(async () => json({}, 401));
		await expect(new DriveClient(tokens(), fetcher).download('F1')).rejects.toBeInstanceOf(
			DriveError
		);
		expect(fetcher).toHaveBeenCalledTimes(2);

		const notFound = vi.fn<typeof fetch>(async () =>
			json({ error: { message: 'File not found: F1.' } }, 404)
		);
		await expect(new DriveClient(tokens(), notFound).download('F1')).rejects.toMatchObject({
			status: 404,
			message: 'Google Drive: 404 File not found: F1.'
		});
	});

	it('finds or creates the app folder once, then uploads into it', async () => {
		const fetcher = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(json({ files: [] }))
			.mockResolvedValueOnce(json({ id: 'NEWFOLDER' }))
			.mockResolvedValueOnce(json({ id: 'FILE1', name: 'a.m4a' }))
			.mockResolvedValueOnce(json({ id: 'FILE2', name: 'b.m4a' }));
		const client = new DriveClient(tokens(), fetcher);
		await expect(client.upload(new Blob(['a']), 'a.m4a')).resolves.toMatchObject({ id: 'FILE1' });
		await expect(client.upload(new Blob(['b']), 'b.m4a')).resolves.toMatchObject({ id: 'FILE2' });
		expect(fetcher).toHaveBeenCalledTimes(4);
		expect(fetcher.mock.calls[1][1]?.method).toBe('POST');
		const metadata = JSON.parse(
			await ((fetcher.mock.calls[3][1]?.body as FormData).get('metadata') as Blob).text()
		);
		expect(metadata.parents).toEqual(['NEWFOLDER']);
	});

	it('reuses an existing folder, and retries the lookup after a failure', async () => {
		const fetcher = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(json({}, 500))
			.mockResolvedValueOnce(json({ files: [{ id: 'OLD' }] }));
		const client = new DriveClient(tokens(), fetcher);
		await expect(client.ensureFolder()).rejects.toThrow(DriveError);
		await expect(client.ensureFolder()).resolves.toBe('OLD');
	});

	it('finds or makes a folder inside another, and uploads into a given folder', async () => {
		const fetcher = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(json({ files: [{ id: 'APP' }] }))
			.mockResolvedValueOnce(json({ files: [] }))
			.mockResolvedValueOnce(json({ id: 'BACKUPS' }))
			.mockResolvedValueOnce(json({ id: 'FILE1', name: 'x.automerge' }));
		const client = new DriveClient(tokens(), fetcher);
		const app = await client.ensureFolder();
		await expect(client.ensureFolder('Backups', app)).resolves.toBe('BACKUPS');
		// Both are remembered.
		await expect(client.ensureFolder()).resolves.toBe('APP');
		await expect(client.ensureFolder('Backups', 'APP')).resolves.toBe('BACKUPS');
		await client.upload(new Blob(['x']), 'x.automerge', 'BACKUPS');
		expect(fetcher).toHaveBeenCalledTimes(4);
		const metadata = JSON.parse(
			await ((fetcher.mock.calls[3][1]?.body as FormData).get('metadata') as Blob).text()
		);
		expect(metadata.parents).toEqual(['BACKUPS']);
	});

	it('lists every page of a folder, and deletes', async () => {
		const fetcher = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(json({ files: [{ id: 'A' }], nextPageToken: 'P2' }))
			.mockResolvedValueOnce(json({ files: [{ id: 'B' }] }))
			.mockResolvedValueOnce(new Response(null, { status: 204 }));
		const client = new DriveClient(tokens(), fetcher);
		expect((await client.listFiles('F')).map((f) => f.id)).toEqual(['A', 'B']);
		expect(fetcher.mock.calls[1][0]).toBe(listFilesRequest('F', 'P2').url);
		await client.delete('A');
		expect(fetcher.mock.calls[2][0]).toBe(deleteFileRequest('A').url);
		expect(fetcher.mock.calls[2][1]?.method).toBe('DELETE');
	});
});

describe('silentTokens', () => {
	const source = (valid: boolean) => {
		const t = tokens();
		return Object.assign(t, { hasValidToken: valid });
	};

	it('hands out a cached token', async () => {
		await expect(silentTokens(source(true)).token()).resolves.toBe('t1');
	});

	it('never asks Google: no token, or a renewal, fails instead', async () => {
		const none = source(false);
		await expect(silentTokens(none).token()).rejects.toBeInstanceOf(TokenNeededError);
		expect(none.calls).toEqual([]);
		const expired = source(true);
		await expect(silentTokens(expired).token({ renew: true })).rejects.toBeInstanceOf(
			TokenNeededError
		);
		expect(expired.calls).toEqual([]);
	});

	it('stops a client at a 401 rather than renew', async () => {
		const fetcher = vi.fn<typeof fetch>(async () => json({}, 401));
		const client = new DriveClient(silentTokens(source(true)), fetcher);
		await expect(client.listFiles('F')).rejects.toBeInstanceOf(TokenNeededError);
		expect(fetcher).toHaveBeenCalledTimes(1);
	});
});
