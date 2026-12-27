import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { encodeOpaquePng } from '../src/lib/server/png';

/** A small photo-like picture: gradients plus repeatable noise, fully opaque. */
function picture(width: number, height: number) {
	const rgba = new Uint8Array(width * height * 4);
	let seed = 7;
	for (let i = 0; i < width * height; i++) {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		const x = i % width;
		const y = Math.floor(i / width);
		rgba.set([(x * 5 + (seed & 15)) & 255, (y * 9 + (seed >> 8)) & 255, (x * y) & 255, 255], i * 4);
	}
	return rgba;
}

describe('share image PNG encoding', () => {
	it('keeps every pixel identical', async () => {
		const [width, height] = [61, 37];
		const rgba = picture(width, height);
		const png = encodeOpaquePng(rgba, width, height);
		expect(png).not.toBeNull();

		const { data, info } = await sharp(png!).raw().toBuffer({ resolveWithObject: true });
		expect([info.width, info.height, info.channels]).toEqual([width, height, 3]);
		const expected = rgba.filter((_, index) => index % 4 !== 3);
		expect(Buffer.compare(data, Buffer.from(expected))).toBe(0);
	});

	it('declines pictures with see-through pixels or the wrong size', () => {
		const rgba = picture(4, 4);
		expect(encodeOpaquePng(rgba, 4, 5)).toBeNull();
		rgba[7] = 128;
		expect(encodeOpaquePng(rgba, 4, 4)).toBeNull();
	});
});
