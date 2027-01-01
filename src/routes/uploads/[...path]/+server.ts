import type { Headers as WorkerHeaders } from '@cloudflare/workers-types';
import { error } from '@sveltejs/kit';
import {
	mediaAudience,
	PUBLIC_EDGE_SECONDS,
	PUBLIC_MEDIA_PREFIXES
} from '$lib/server/media-access';
import type { RequestHandler } from './$types';

function fallbackContentType(pathname: string): string {
	const ext = pathname.split('.').pop()?.toLowerCase();
	switch (ext) {
		case 'pdf':
			return 'application/pdf';
		case 'jpg':
		case 'jpeg':
			return 'image/jpeg';
		case 'png':
			return 'image/png';
		case 'webp':
			return 'image/webp';
		default:
			return 'application/octet-stream';
	}
}

type EdgePlatform = {
	caches?: { default: Cache };
	context?: { waitUntil(promise: Promise<unknown>): void };
};

export const GET: RequestHandler = async ({ params, platform, request, url }) => {
	const key = params.path;
	if (
		!key ||
		key.includes('\\') ||
		key.split('/').some((part) => !part || part === '..' || part === '.')
	) {
		error(400, 'Invalid path');
	}
	const bucket = platform?.env.UPLOADS;
	if (!bucket) error(503, 'Storage unavailable');
	const { caches, context } = (platform ?? {}) as EdgePlatform;
	// Keyed on the file address; the cache answers ranges and revalidation itself.
	const cacheKey = `${url.origin}${url.pathname}`;
	const cached = await caches?.default.match(new Request(cacheKey, { headers: request.headers }));
	if (cached) return cached;

	// SvelteKit exposes the DOM types for workerd's native Headers and streams.
	const conditions = request.headers as unknown as WorkerHeaders;
	const object = await bucket.get(key, {
		onlyIf: conditions,
		range: conditions.has('range') ? conditions : undefined
	});
	if (!object) error(404, 'Not found');
	// Files of unpublished records are for moderators and admins; others get the same 404 as a
	// missing file. Refusals are never cached.
	const audience = await mediaAudience(key, request.headers, url.origin);
	if (!audience) {
		if ('body' in object) await (object.body as ReadableStream).cancel();
		error(404, 'Not found');
	}
	const headers = new Headers({
		// A listing can be taken down, so its files are not cached for long.
		'Cache-Control':
			audience === 'staff'
				? 'private, no-store'
				: PUBLIC_MEDIA_PREFIXES.some((prefix) => key.startsWith(prefix))
					? (object.httpMetadata?.cacheControl ?? 'public, max-age=3600')
					: `public, max-age=${PUBLIC_EDGE_SECONDS}, s-maxage=${PUBLIC_EDGE_SECONDS}`,
		'Last-Modified': object.uploaded.toUTCString(),
		'Accept-Ranges': 'bytes',
		ETag: object.httpEtag
	});
	if (!('body' in object)) {
		return new Response(null, {
			status:
				request.headers.has('if-match') || request.headers.has('if-unmodified-since') ? 412 : 304,
			headers
		});
	}
	const body = object.body as ReadableStream;
	const stored = object.httpMetadata?.contentType;
	const type = !stored || stored === 'application/octet-stream' ? fallbackContentType(key) : stored;
	headers.set('Content-Type', type);
	if (type === 'application/pdf') headers.set('Content-Disposition', 'inline');
	else if (!/^(image\/(jpeg|png|webp|gif|avif)|application\/pdf)$/i.test(type)) {
		headers.set('Content-Disposition', 'attachment');
	}
	const range = object.range;
	if (
		request.headers.has('range') &&
		range &&
		'offset' in range &&
		range.offset !== undefined &&
		range.length !== undefined
	) {
		headers.set(
			'Content-Range',
			`bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`
		);
		headers.set('Content-Length', String(range.length));
		return new Response(body, { status: 206, headers });
	}
	headers.set('Content-Length', String(object.size));
	const response = new Response(body, { headers });
	// Only whole files anyone may read; a file that needed a signed-in viewer is never stored.
	if (audience === 'public' && caches && context) {
		context.waitUntil(caches.default.put(cacheKey, response.clone()));
	}
	return response;
};
