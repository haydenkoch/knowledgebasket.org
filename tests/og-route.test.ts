import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { GET as ogGet } from '../src/routes/og.png/+server';

// Vitest runs without the adapter's asset manifest.
vi.mock('$app/server', () => ({
	read: (url: string) => new Response(readFileSync('.' + url))
}));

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

		// The red bear is part of the IFS logo. The old yellow basket had no red pixels.
		const mark = await sharp(bytes)
			.extract({ left: 52, top: 34, width: 102, height: 102 })
			.removeAlpha()
			.raw()
			.toBuffer();
		let red = 0;
		for (let i = 0; i < mark.length; i += 3) {
			if (mark[i] > 90 && mark[i] > mark[i + 1] * 2 && mark[i] > mark[i + 2] * 2) red++;
		}
		expect(red).toBeGreaterThan(300);
	});

	it('keeps the section colors under the text and the landscape visible above it', async () => {
		const views = new Set<string>();
		const colors = {
			site: '#172647',
			events: '#172647',
			funding: '#762b0c',
			jobs: '#2b4336',
			redpages: '#6f3133',
			toolbox: '#172647'
		};
		for (const [theme, color] of Object.entries(colors)) {
			const url = new URL('https://kb.example.com/og.png?theme=' + theme);
			const response = await ogGet({ url } as Parameters<typeof ogGet>[0]);
			const image = sharp(await response.arrayBuffer());
			const bottom = await image
				.clone()
				.extract({ left: 0, top: 620, width: 1200, height: 10 })
				.resize(1, 1, { fit: 'fill' })
				.removeAlpha()
				.raw()
				.toBuffer();
			Buffer.from(color.slice(1), 'hex').forEach((channel, i) => {
				expect(Math.abs(bottom[i] - channel), theme).toBeLessThan(15);
			});
			const sky = await image
				.extract({ left: 800, top: 25, width: 310, height: 160 })
				.resize(32, 16)
				.greyscale()
				.raw()
				.toBuffer();
			expect(Math.max(...sky) - Math.min(...sky), theme).toBeGreaterThan(25);
			views.add(sky.toString('base64'));
		}
		expect(views.size).toBe(6);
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
