import type { RequestHandler } from './$types';
import sharp from 'sharp';
import mark from '$lib/assets/logo.png';
import { read } from '$app/server';
import { heroes } from '$lib/assets/heroes';
import { SEO_SITE_NAME } from '$lib/seo/site';

const WIDTH = 1200;
const HEIGHT = 630;
const MARGIN = 60;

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

// Reserve space from the bottom up so longer titles never displace the caption.
async function textLayer(
	value: string,
	font: string,
	bottom: number,
	height: number,
	left = MARGIN
) {
	const width = WIDTH - left - MARGIN;
	const text = {
		text: `<span foreground="#fffdf6">${escapeXml(value)}</span>`,
		font,
		width,
		wrap: 'word-char' as const,
		rgba: true
	};
	const natural = sharp({ text });
	// Fit long titles by reflowing the words at a smaller font size.
	const layer =
		((await natural.metadata()).height ?? 0) > height
			? sharp({ text: { ...text, height } })
			: natural;
	const { data, info } = await layer.png().toBuffer({ resolveWithObject: true });
	return { input: data, left, top: bottom - info.height };
}

export const GET: RequestHandler = async ({ url }) => {
	const theme = url.searchParams.get('theme') ?? '';
	const photo = Object.hasOwn(heroes, theme) ? heroes[theme as keyof typeof heroes] : heroes.home;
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
	const caption = await textLayer(meta, 'sans-serif 35', HEIGHT - MARGIN, 88);
	const heading = await textLayer(title, 'Georgia Bold 92', caption.top - 42, 254);
	const logo = await sharp(await read(mark).arrayBuffer())
		.resize(108)
		.png()
		.toBuffer();
	const fade = heading.top / HEIGHT;
	const shade =
		Buffer.from(`<svg width="${WIDTH}" height="${HEIGHT}" xmlns="http://www.w3.org/2000/svg">
		<linearGradient id="shade" x2="0" y2="1">
			<stop stop-color="${photo.shade}" stop-opacity=".92"/>
			<stop offset=".16" stop-color="${photo.shade}" stop-opacity=".67"/>
			<stop offset="${fade * 0.6}" stop-color="${photo.shade}" stop-opacity=".05"/>
			<stop offset="${fade}" stop-color="${photo.shade}" stop-opacity=".74"/>
			<stop offset="1" stop-color="${photo.shade}"/>
		</linearGradient>
		<rect width="100%" height="100%" fill="url(#shade)"/>
	</svg>`);
	const png = await sharp(await read(photo.src).arrayBuffer())
		.resize(WIDTH, HEIGHT)
		.composite([
			{ input: shade },
			{ input: logo, left: MARGIN - 9, top: 32 },
			await textLayer(eyebrow, 'sans-serif Bold 33', 102, 56, 176),
			heading,
			caption
		])
		.png({ palette: true, effort: 2 })
		.toBuffer();

	return new Response(new Uint8Array(png), {
		headers: {
			'Content-Type': 'image/png',
			'Cache-Control': 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400'
		}
	});
};
