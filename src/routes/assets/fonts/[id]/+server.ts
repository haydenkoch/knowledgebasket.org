import { env } from '$env/dynamic/private';
import { error } from '@sveltejs/kit';
import { fontSourceId, localWordPressFontSource } from '$lib/server/wordpress-fonts';
import type { RequestHandler } from './$types';
export const GET: RequestHandler = async ({ params }) => {
	if (env.CONTENT_PROVIDER !== 'wordpress' || !/^[a-f0-9]{64}$/.test(params.id)) throw error(404);
	const base = new URL(env.CMS_INTERNAL_URL ?? '');
	if (
		base.protocol !== 'https:' &&
		!(base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))
	)
		throw error(503);
	const design = await fetch(new URL('/wp-json/kb/v1/design', base), {
		redirect: 'error',
		signal: AbortSignal.timeout(3000)
	});
	if (!design.ok) throw error(503);
	const data = await design.json();
	const face = Array.isArray(data.fontFaces)
		? data.fontFaces
				.slice(0, 80)
				.find(
					(entry: { src?: unknown }) =>
						typeof entry?.src === 'string' && fontSourceId(entry.src) === params.id
				)
		: null;
	const url = face && localWordPressFontSource(face.src);
	if (!url) throw error(404);
	const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
	if (!response.ok || !response.body) throw error(404);
	const reader = response.body.getReader(),
		parts: Uint8Array[] = [];
	let length = 0;
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		length += value.length;
		if (length > 10 * 1024 * 1024) {
			await reader.cancel();
			throw error(413);
		}
		parts.push(value);
	}
	const bytes = new Uint8Array(length);
	let offset = 0;
	for (const part of parts) {
		bytes.set(part, offset);
		offset += part.length;
	}
	const extension = url.pathname.split('.').pop()!;
	return new Response(bytes, {
		headers: {
			'Content-Type': (
				{ woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf' } as Record<
					string,
					string
				>
			)[extension.toLowerCase()],
			'Cache-Control': 'public, max-age=3600',
			'X-Content-Type-Options': 'nosniff'
		}
	});
};
