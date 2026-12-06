// Serves a built copy of the app as static files, falling back to index.html like the Workers
// deployment does. e2e/preview.test.ts uses it to serve the preview-mode build on a second port: a
// second preview origin (like another branch's preview) that shares the first one's cookies.
//
//   node e2e/static-server.ts <dir> <port>
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';

const [dir = 'build', port = '4175'] = process.argv.slice(2);
const root = resolve(dir);

const TYPES: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json',
	'.webmanifest': 'application/manifest+json',
	'.wasm': 'application/wasm',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.ico': 'image/x-icon',
	'.txt': 'text/plain; charset=utf-8',
	'.woff2': 'font/woff2'
};

async function file(path: string): Promise<string | undefined> {
	try {
		return (await stat(path)).isFile() ? path : undefined;
	} catch {
		return undefined;
	}
}

createServer(async (req, res) => {
	const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
	const target = normalize(join(root, pathname));
	const found =
		(target.startsWith(root) &&
			((await file(target)) ?? (await file(join(target, 'index.html'))))) ||
		join(root, 'index.html');
	try {
		const body = await readFile(found);
		res.writeHead(200, {
			'content-type': TYPES[extname(found)] ?? 'application/octet-stream',
			'cache-control': 'no-cache'
		});
		res.end(body);
	} catch {
		res.writeHead(404).end('Not found');
	}
}).listen(Number(port), () => console.log(`Serving ${root} on port ${port}`));
