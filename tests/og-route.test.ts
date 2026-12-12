import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { GET as ogGet } from '../src/routes/og.png/+server';

describe('dynamic OG image route', () => {
	it('returns a cached PNG response', async () => {
		const response = await ogGet({
			url: new URL(
				'https://kb.example.com/og.png?title=Future%20Rivers&eyebrow=Knowledge%20Basket&theme=organization'
			)
		} as Parameters<typeof ogGet>[0]);

		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('image/png');
		expect(response.headers.get('cache-control')).toContain('max-age=86400');

		const bytes = new Uint8Array(await response.arrayBuffer());
		expect(Array.from(bytes.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
		expect(bytes.length).toBeGreaterThan(1024);
	});

	it.each(['Knowledge Basket', 'Arts & <Culture> '.repeat(8), 'W'.repeat(120)])(
		'keeps a light title and caption inside the card for %s',
		async (title) => {
			const url = new URL('https://kb.example.com/og.png');
			url.searchParams.set('title', title);
			url.searchParams.set('meta', 'Community opportunities in the Sierra Nevada '.repeat(3));
			const response = await ogGet({ url } as Parameters<typeof ogGet>[0]);
			const { data, info } = await sharp(await response.arrayBuffer())
				.removeAlpha()
				.greyscale()
				.raw()
				.toBuffer({ resolveWithObject: true });
			expect([info.width, info.height]).toEqual([1200, 630]);

			// Measure the rendered pixels so a valid PNG with invisible text still fails.
			const lightPixels = (first: number, last: number) =>
				data.subarray(first * info.width, last * info.width).filter((v) => v > 180).length;
			expect(lightPixels(170, 455)).toBeGreaterThan(2000);
			expect(lightPixels(460, 480)).toBe(0);
			expect(lightPixels(480, 580)).toBeGreaterThan(1000);
			expect(data.some((v, i) => v > 180 && i % info.width >= 1150)).toBe(false);
		}
	);
});
