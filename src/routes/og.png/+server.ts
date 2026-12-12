import type { RequestHandler } from './$types';
import sharp from 'sharp';
import mark from '$lib/assets/favicon.svg?raw';
import { getSeoThemePalette, SEO_SITE_NAME, type SeoTheme } from '$lib/seo/site';

const WIDTH = 1200;
const HEIGHT = 630;
const ALLOWED_THEMES = new Set<SeoTheme>([
	'site',
	'about',
	'open-source',
	'events',
	'funding',
	'jobs',
	'redpages',
	'toolbox',
	'organization',
	'venue',
	'neutral'
]);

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

function normalizeTheme(value: string | null): SeoTheme {
	return value && ALLOWED_THEMES.has(value as SeoTheme) ? (value as SeoTheme) : 'site';
}

// Fit actual glyphs in separate bands. A character count cannot predict rendered width.
async function textLayer(
	value: string,
	font: string,
	color: string,
	centerY: number,
	height: number,
	left = 72
) {
	const width = WIDTH - left - 72;
	const { data, info } = await sharp({
		text: {
			text: `<span foreground="${color}">${escapeXml(value)}</span>`,
			font,
			width,
			wrap: 'word-char',
			rgba: true
		}
	})
		.resize({ width, height, fit: 'inside', withoutEnlargement: true })
		.png()
		.toBuffer({ resolveWithObject: true });
	return { input: data, left, top: centerY - Math.round(info.height / 2) };
}

export const GET: RequestHandler = async ({ url }) => {
	const title = sanitizeText(url.searchParams.get('title'), SEO_SITE_NAME, 120);
	const eyebrow = sanitizeText(
		url.searchParams.get('eyebrow'),
		title === SEO_SITE_NAME ? 'Indigenous Futures Society' : SEO_SITE_NAME,
		48
	);
	const meta = sanitizeText(
		url.searchParams.get('meta'),
		'Indigenous-led opportunities, directories, and practical resources',
		96
	);
	const { background, text, accent, muted } = getSeoThemePalette(
		normalizeTheme(url.searchParams.get('theme'))
	);
	const logo = await sharp(Buffer.from(mark)).resize(104).png().toBuffer();
	const png = await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background } })
		.composite([
			{ input: logo, left: 55, top: 48 },
			await textLayer(eyebrow, 'sans-serif Bold 32', accent, 100, 78, 180),
			await textLayer(title, 'Georgia Bold 76', text, 314, 278),
			await textLayer(meta, 'sans-serif 34', muted, 532, 92)
		])
		.png()
		.toBuffer();

	return new Response(new Uint8Array(png), {
		headers: {
			'Content-Type': 'image/png',
			'Cache-Control': 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400'
		}
	});
};
