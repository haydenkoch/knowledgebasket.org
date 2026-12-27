import { error } from '@sveltejs/kit';
import { mediaAudience, PUBLIC_EDGE_SECONDS } from '$lib/server/media-access';
import { canViewItemDetail } from '$lib/server/public-item';
import { getResourceBySlug } from '$lib/server/toolbox';
import {
	fetchSafeOutboundResource,
	normalizePublicHttpUrl,
	readBodyWithLimit
} from '$lib/server/url-safety';

const MAX_PREVIEW_BYTES = 25 * 1024 * 1024;
const REMOTE_PREVIEW_TIMEOUT_MS = 20_000;

function isPdfUrl(value: string | null | undefined) {
	return Boolean(value && /\.pdf(?:$|[?#])/i.test(value));
}

/** Maps a stored `/uploads/…` or `/resources/…` path to its R2 key, or null if it is unsafe. */
function localObjectKey(value: string): string | null {
	const match = /^\/(uploads|resources)\/(.+)$/.exec(value);
	if (!match || /[?#\\]/.test(match[2])) return null;
	let key: string;
	try {
		key = decodeURIComponent(match[2]);
	} catch {
		return null;
	}
	if (
		key.includes('\\') ||
		key.split('/').some((part) => !part || part === '.' || part === '..') ||
		!/\.pdf$/i.test(key)
	) {
		return null;
	}
	return match[1] === 'resources' ? `resources/${key}` : key;
}

export async function GET({ params, locals, platform, request, url }) {
	const item = await getResourceBySlug(params.slug);
	if (!item || !canViewItemDetail(item, locals.user)) throw error(404, 'Resource not found');

	const fileUrl = item.fileUrl?.trim() ?? null;
	const objectKey = fileUrl?.startsWith('/') ? localObjectKey(fileUrl) : null;
	const remoteUrl = objectKey
		? null
		: [normalizePublicHttpUrl(fileUrl), normalizePublicHttpUrl(item.externalUrl)].find(isPdfUrl);

	if (!objectKey && !remoteUrl) throw error(404, 'Preview not available');

	// A stored file obeys the same rule as /uploads: the listing being visible is not enough.
	const audience = objectKey ? await mediaAudience(objectKey, request.headers, url.origin) : null;
	if (objectKey && !audience) throw error(404, 'Preview not available');

	let body: Uint8Array<ArrayBuffer>;
	if (objectKey) {
		const object = await platform?.env.UPLOADS?.get(objectKey);
		if (!object || !('body' in object)) throw error(404, 'Preview not available');
		const stored = object.httpMetadata?.contentType;
		if (stored && !/^application\/(pdf|octet-stream)\b/i.test(stored)) {
			throw error(404, 'Preview not available');
		}
		try {
			const stream = new Response(object.body as ReadableStream);
			body = new Uint8Array(await readBodyWithLimit(stream, MAX_PREVIEW_BYTES));
		} catch {
			throw error(404, 'Preview not available');
		}
	} else {
		try {
			// Global fetch, not event.fetch: a same-origin URL must never carry the visitor's cookies.
			const upstream = await fetchSafeOutboundResource(globalThis.fetch, remoteUrl!, {
				headers: { accept: 'application/pdf,application/octet-stream;q=0.9' },
				signal: AbortSignal.timeout(REMOTE_PREVIEW_TIMEOUT_MS)
			});
			if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
			body = new Uint8Array(await readBodyWithLimit(upstream, MAX_PREVIEW_BYTES));
		} catch {
			throw error(502, 'Preview unavailable');
		}
	}

	// Only real PDFs are served, whatever the upstream or stored type claims.
	if (new TextDecoder().decode(body.subarray(0, 5)) !== '%PDF-') {
		throw error(objectKey ? 404 : 502, 'Preview unavailable');
	}

	return new Response(body, {
		headers: {
			'Content-Type': 'application/pdf',
			'Content-Disposition': 'inline',
			'X-Content-Type-Options': 'nosniff',
			// Only public R2 objects may sit in shared caches; unpublished and remote previews stay private.
			'Cache-Control':
				audience === 'public' && canViewItemDetail(item, null)
					? `public, max-age=${PUBLIC_EDGE_SECONDS}, s-maxage=${PUBLIC_EDGE_SECONDS}`
					: 'private, no-store'
		}
	});
}
