import { describe, expect, it } from 'vitest';
import {
	compareInventory,
	isPlainMd5Etag,
	isSameObject,
	needsContentHash,
	planCopy,
	servingDifferences
} from '../scripts/lib/bucket-copy-plan.mjs';

const md5a = '"0cc175b9c0f1b6a831c399e269772661"';
const md5b = '"92eb5ffee6ae2fec3ad71c777531578f"';
const multipart = '"d41d8cd98f00b204e9800998ecf8427e-3"';
const older = new Date('2026-01-01T00:00:00Z');
const newer = new Date('2026-02-01T00:00:00Z');

describe('bucket copy plan', () => {
	it('recognises plain MD5 ETags only', () => {
		expect(isPlainMd5Etag(md5a)).toBe(true);
		expect(isPlainMd5Etag(md5a.toUpperCase())).toBe(true);
		expect(isPlainMd5Etag(multipart)).toBe(false);
		expect(isPlainMd5Etag(undefined)).toBe(false);
		expect(isPlainMd5Etag('"abc"')).toBe(false);
	});

	it('treats a missing destination or a different size as not copied', () => {
		expect(isSameObject({ key: 'a', size: 1, etag: md5a }, undefined)).toBe(false);
		expect(isSameObject({ key: 'a', size: 1, etag: md5a }, { key: 'a', size: 2, etag: md5a })).toBe(
			false
		);
	});

	it('lets two plain MD5 ETags decide, whatever the dates', () => {
		const source = { key: 'a', size: 5, etag: md5a, lastModified: newer };
		expect(isSameObject(source, { key: 'a', size: 5, etag: md5a, lastModified: older })).toBe(true);
		// Same size, different content: the old size-only check skipped this.
		expect(isSameObject(source, { key: 'a', size: 5, etag: md5b, lastModified: newer })).toBe(
			false
		);
	});

	// Review 2, P2-5: equal size and a newer destination passed even when the bytes differed.
	it('never takes size and dates as proof when an ETag is multipart or missing', () => {
		const source = { key: 'a', size: 5, etag: multipart, lastModified: older };
		const copy = { key: 'a', size: 5, etag: md5a, lastModified: newer };
		expect(isSameObject(source, copy)).toBe(false);
		expect(needsContentHash(source, copy)).toBe(true);
		expect(isSameObject({ key: 'a', size: 5, lastModified: older }, copy)).toBe(false);
		expect(needsContentHash({ key: 'a', size: 5 }, { ...copy, size: 6 })).toBe(false);
		expect(needsContentHash({ key: 'a', size: 5, etag: md5a }, copy)).toBe(false);

		expect(planCopy([source], new Map([['a', copy]])).toCopy).toEqual([source]);
		const result = compareInventory([source], new Map([['a', copy]]));
		expect(result.unverified).toEqual(['a']);
		expect(result.different).toEqual([]);
	});

	it('compares the headers a copy serves', () => {
		const source = { ContentType: 'image/png', CacheControl: 'public, max-age=3600' };
		expect(servingDifferences(source, { ...source, ContentDisposition: undefined })).toEqual([]);
		expect(
			servingDifferences(source, {
				ContentType: 'application/octet-stream',
				ContentEncoding: 'gzip'
			})
		).toEqual(['ContentType', 'CacheControl', 'ContentEncoding']);
	});

	it('plans copies and compares per object', () => {
		const inventory = [
			{ key: 'uploads/same', size: 5, etag: md5a },
			{ key: 'uploads/changed', size: 5, etag: md5a },
			{ key: 'resources/new.pdf', size: 3, etag: md5b, filePath: '/r/new.pdf' }
		];
		const destination = new Map([
			['uploads/same', { key: 'uploads/same', size: 5, etag: md5a }],
			['uploads/changed', { key: 'uploads/changed', size: 5, etag: md5b }],
			['uploads/extra', { key: 'uploads/extra', size: 9, etag: md5b }],
			['system/logo.png', { key: 'system/logo.png', size: 1, etag: md5a }]
		]);
		const plan = planCopy(inventory, destination);
		expect(plan.toCopy.map((item) => item.key)).toEqual(['uploads/changed', 'resources/new.pdf']);
		expect(plan.present.map((item) => item.key)).toEqual(['uploads/same']);

		const result = compareInventory(inventory, destination);
		expect(result.ok).toBe(false);
		expect(result.different).toEqual(['uploads/changed']);
		expect(result.missing).toEqual(['resources/new.pdf']);
		expect(result.extra).toEqual(['uploads/extra']);
		expect(result.otherPrefixes).toEqual(['system/']);
		expect(result.rows.find((row) => row.prefix === 'uploads/')).toMatchObject({
			sourceObjects: 2,
			destinationObjects: 2,
			status: 'MISMATCH'
		});

		destination.set('uploads/changed', { key: 'uploads/changed', size: 5, etag: md5a });
		destination.set('resources/new.pdf', { key: 'resources/new.pdf', size: 3, etag: md5b });
		expect(compareInventory(inventory, destination).ok).toBe(true);
	});
});
