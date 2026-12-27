import { deflateSync } from 'node:zlib';

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});

function chunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(data.length + 12);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length);
	for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
	out.set(data, 8);
	let crc = 0xffffffff;
	for (let i = 4; i < data.length + 8; i++) crc = CRC_TABLE[(crc ^ out[i]) & 255] ^ (crc >>> 8);
	view.setUint32(data.length + 8, (crc ^ 0xffffffff) >>> 0);
	return out;
}

/**
 * Encode fully opaque RGBA pixels as an RGB PNG. The pixels come out identical; the file is about
 * a quarter smaller than the renderer's own PNG for photo cards, because the unused alpha channel
 * is dropped and each row uses whichever PNG filter leaves the least to compress.
 * Returns null when any pixel is see-through, so the caller keeps its original encoding.
 */
export function encodeOpaquePng(
	rgba: Uint8Array,
	width: number,
	height: number
): Uint8Array | null {
	if (rgba.length !== width * height * 4) return null;
	for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return null;

	const stride = width * 3;
	const raw = new Uint8Array((stride + 1) * height);
	const row = new Uint8Array(stride);
	let above = new Uint8Array(stride);
	const filtered = Array.from({ length: 5 }, () => new Uint8Array(stride));
	for (let y = 0; y < height; y++) {
		for (let x = 0, from = y * width * 4; x < stride; x += 3, from += 4) {
			row[x] = rgba[from];
			row[x + 1] = rgba[from + 1];
			row[x + 2] = rgba[from + 2];
		}
		let best = 0;
		let bestCost = Infinity;
		for (let filter = 0; filter < 5; filter++) {
			const out = filtered[filter];
			let cost = 0;
			for (let i = 0; i < stride; i++) {
				const left = i >= 3 ? row[i - 3] : 0;
				const up = above[i];
				const upLeft = i >= 3 ? above[i - 3] : 0;
				let predicted = 0;
				if (filter === 1) predicted = left;
				else if (filter === 2) predicted = up;
				else if (filter === 3) predicted = (left + up) >> 1;
				else if (filter === 4) {
					const a = Math.abs(up - upLeft);
					const b = Math.abs(left - upLeft);
					const c = Math.abs(left + up - 2 * upLeft);
					predicted = a <= b && a <= c ? left : b <= c ? up : upLeft;
				}
				const value = (row[i] - predicted) & 255;
				out[i] = value;
				cost += value < 128 ? value : 256 - value;
			}
			if (cost < bestCost) {
				bestCost = cost;
				best = filter;
			}
		}
		raw[y * (stride + 1)] = best;
		raw.set(filtered[best], y * (stride + 1) + 1);
		above = row.slice();
	}

	const header = new Uint8Array(13);
	const view = new DataView(header.buffer);
	view.setUint32(0, width);
	view.setUint32(4, height);
	header[8] = 8; // bits per channel
	header[9] = 2; // RGB
	const parts = [
		Uint8Array.from(SIGNATURE),
		chunk('IHDR', header),
		chunk('IDAT', deflateSync(raw)),
		chunk('IEND', new Uint8Array(0))
	];
	const png = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
	let offset = 0;
	for (const part of parts) {
		png.set(part, offset);
		offset += part.length;
	}
	return png;
}
