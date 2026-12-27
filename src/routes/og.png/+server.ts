import type { RequestHandler } from './$types';
import { Resvg, initResvg } from '@cf-wasm/resvg';
import { read } from '$app/server';
import bold from '@expo-google-fonts/lato/700Bold/Lato_700Bold.ttf?inline';
import regular from '@expo-google-fonts/lato/400Regular/Lato_400Regular.ttf?inline';
import { heroes } from '$lib/assets/heroes';
import mark from '$lib/assets/logo.png';
import home from '$lib/assets/og/home.jpg';
import events from '$lib/assets/og/events.jpg';
import funding from '$lib/assets/og/funding.jpg';
import jobs from '$lib/assets/og/jobs.jpg';
import redpages from '$lib/assets/og/redpages.jpg';
import toolbox from '$lib/assets/og/toolbox.jpg';
import { SEO_SITE_NAME } from '$lib/seo/site';
import { encodeOpaquePng } from '$lib/server/png';

// resvg cannot decode WebP, so link previews use 1200×630 JPEG crops of the hero photos.
const photos = { home, events, funding, jobs, redpages, toolbox };

const WIDTH = 1200;
const HEIGHT = 630;
const MARGIN = 60;
const TEXT = '#fffdf6';

const fontBuffer = (dataUri: string) => Buffer.from(dataUri.split(',')[1], 'base64');
const options = {
	font: {
		fontBuffers: [fontBuffer(bold), fontBuffer(regular)],
		defaultFontFamily: 'Lato',
		loadSystemFonts: false
	}
};
const svg = (body: string, width = WIDTH, height = HEIGHT) =>
	`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`;

function escapeXml(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&apos;');
}

function sanitizeText(value: string | null, fallback: string, maxLength: number): string {
	const normalized = value?.replace(/[\s\p{Cc}]+/gu, ' ').trim();
	if (!normalized || /^\p{Default_Ignorable_Code_Point}+$/u.test(normalized)) return fallback;
	return normalized.length > maxLength
		? `${normalized.slice(0, maxLength - 1).trimEnd()}…`
		: normalized;
}

function wrap(value: string, capacity: number): string[] {
	const lines: string[] = [];
	const remaining = Array.from(value);
	while (remaining.length > capacity) {
		const space = remaining.lastIndexOf(' ', capacity);
		lines.push(
			remaining
				.splice(0, space > capacity / 2 ? space + 1 : capacity)
				.join('')
				.trim()
		);
	}
	if (remaining.length) lines.push(remaining.join(''));
	return lines;
}

// Text is laid out from the bottom up so a long title never displaces the caption.
// Long text reflows at a smaller size first; the measured glyphs are then fitted to the band.
function textLayer(
	value: string,
	size: number,
	weight: 400 | 700,
	bottom: number,
	height: number,
	left = MARGIN
) {
	const width = WIDTH - left - MARGIN;
	let fontSize = size;
	let lines = wrap(value, Math.floor(width / (fontSize * 0.55)));
	while (fontSize > size * 0.4 && lines.length * fontSize * 1.12 > height) {
		fontSize *= 0.9;
		lines = wrap(value, Math.floor(width / (fontSize * 0.55)));
	}
	const text = lines
		.map(
			(line, index) =>
				`<text y="${fontSize * (index + 1) * 1.12}" fill="${TEXT}" font-family="Lato" font-weight="${weight}" font-size="${fontSize}">${escapeXml(line)}</text>`
		)
		.join('');
	const measure = new Resvg(svg(text, WIDTH * 3, HEIGHT * 3), options);
	const bounds = measure.innerBBox();
	try {
		if (!bounds) return { svg: '', top: bottom };
		const scale = Math.min(1, width / bounds.width, height / bounds.height);
		const top = bottom - bounds.height * scale;
		return {
			svg: `<g transform="translate(${left - bounds.x * scale} ${top - bounds.y * scale}) scale(${scale})">${text}</g>`,
			top
		};
	} finally {
		bounds?.free();
		measure.free();
	}
}

async function dataUri(url: string, type: string) {
	const bytes = Buffer.from(await read(url).arrayBuffer());
	return `data:${type};base64,${bytes.toString('base64')}`;
}

export const GET: RequestHandler = async ({ url }) => {
	const theme = url.searchParams.get('theme') ?? '';
	const key = Object.hasOwn(photos, theme) ? (theme as keyof typeof photos) : 'home';
	const { shade } = heroes[key];
	const title = sanitizeText(url.searchParams.get('title'), SEO_SITE_NAME, 120);
	const eyebrow =
		title === SEO_SITE_NAME
			? 'Indigenous Futures Society'
			: sanitizeText(url.searchParams.get('eyebrow'), SEO_SITE_NAME, 48);
	const meta = sanitizeText(
		url.searchParams.get('meta'),
		'Indigenous-led opportunities, directories, and practical resources',
		96
	);

	await initResvg.ensure();
	const [photo, logo] = await Promise.all([
		dataUri(photos[key], 'image/jpeg'),
		dataUri(mark, 'image/png')
	]);
	const caption = textLayer(meta, 35, 400, HEIGHT - MARGIN, 88);
	const heading = textLayer(title, 92, 700, caption.top - 42, 254);
	const label = textLayer(eyebrow, 33, 700, 102, 56, 176);
	const fade = heading.top / HEIGHT;

	const card = new Resvg(
		svg(`
		<defs>
			<linearGradient id="shade" x2="0" y2="1">
				<stop stop-color="${shade}" stop-opacity=".92"/>
				<stop offset=".16" stop-color="${shade}" stop-opacity=".67"/>
				<stop offset="${fade * 0.6}" stop-color="${shade}" stop-opacity=".05"/>
				<stop offset="${fade}" stop-color="${shade}" stop-opacity=".74"/>
				<stop offset="1" stop-color="${shade}"/>
			</linearGradient>
		</defs>
		<image href="${photo}" width="${WIDTH}" height="${HEIGHT}" preserveAspectRatio="xMidYMid slice"/>
		<rect width="100%" height="100%" fill="url(#shade)"/>
		<image href="${logo}" x="${MARGIN - 9}" y="32" width="108" height="108"/>
		${label.svg}
		${heading.svg}
		${caption.svg}
	`),
		options
	);
	let png: Uint8Array;
	try {
		const image = card.render();
		try {
			// Same pixels, about a quarter fewer bytes than the renderer's own PNG.
			png = encodeOpaquePng(image.pixels, image.width, image.height) ?? image.asPng();
		} finally {
			image.free();
		}
	} finally {
		card.free();
	}

	return new Response(new Uint8Array(png), {
		headers: {
			'Content-Type': 'image/png',
			'Cache-Control': 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400'
		}
	});
};
