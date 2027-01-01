import { describe, expect, it } from 'vitest';
import {
	buildPublicAssetUrlFromBase,
	normalizePublicAssetBaseUrl,
	resolveAbsoluteUrl,
	rewriteLegacyLocalObjectStorageUrlsInValue
} from '../src/lib/config/public-assets';
import {
	parseLegacyAssetHosts,
	rewriteLegacyLocalObjectStorageUrl,
	rewriteLegacyLocalObjectStorageUrlsInValue as rewriteWithOptions
} from '../src/lib/config/public-assets-core';
import { GET as redirectKbUploads } from '../src/routes/kb-uploads/[...path]/+server';
import {
	DEFAULT_SIZES_CARD,
	getPlaceholderImage,
	getPlaceholderImageSrcset
} from '../src/lib/data/placeholders';

describe('public asset URL helpers', () => {
	it('normalizes PUBLIC_ASSET_BASE_URL values', () => {
		expect(normalizePublicAssetBaseUrl('https://assets.example.com/kb-uploads/')).toBe(
			'https://assets.example.com/kb-uploads'
		);
	});

	it('builds public object URLs from a base URL and object key', () => {
		expect(
			buildPublicAssetUrlFromBase(
				'https://assets.example.com/kb-uploads',
				'placeholders/landscapes/960/tunnel-view-5282.webp'
			)
		).toBe(
			'https://assets.example.com/kb-uploads/placeholders/landscapes/960/tunnel-view-5282.webp'
		);
	});

	it('builds placeholder image URLs and srcsets from the public asset base', () => {
		const baseUrl = 'https://assets.example.com/kb-uploads';

		expect(getPlaceholderImage(0, { baseUrl })).toBe(
			'https://assets.example.com/kb-uploads/placeholders/landscapes/960/carson-pass-2-winnemucca-lk-2.webp'
		);

		expect(
			getPlaceholderImageSrcset(0, {
				baseUrl
			})
		).toEqual({
			src: 'https://assets.example.com/kb-uploads/placeholders/landscapes/960/carson-pass-2-winnemucca-lk-2.jpg',
			srcSet: [
				'https://assets.example.com/kb-uploads/placeholders/landscapes/320/carson-pass-2-winnemucca-lk-2.webp 320w',
				'https://assets.example.com/kb-uploads/placeholders/landscapes/640/carson-pass-2-winnemucca-lk-2.webp 640w',
				'https://assets.example.com/kb-uploads/placeholders/landscapes/960/carson-pass-2-winnemucca-lk-2.webp 960w',
				'https://assets.example.com/kb-uploads/placeholders/landscapes/1280/carson-pass-2-winnemucca-lk-2.webp 1280w',
				'https://assets.example.com/kb-uploads/placeholders/landscapes/1920/carson-pass-2-winnemucca-lk-2.webp 1920w'
			].join(', '),
			sizes: DEFAULT_SIZES_CARD
		});
	});

	it('resolves upload paths against the public asset base when available', () => {
		expect(
			resolveAbsoluteUrl('/uploads/brand/logo.png', {
				origin: 'https://kb.example.com',
				baseUrl: 'https://assets.example.com/kb-uploads'
			})
		).toBe('https://assets.example.com/kb-uploads/brand/logo.png');
	});

	it('rewrites legacy local object storage URLs to the public asset base', () => {
		expect(
			resolveAbsoluteUrl('http://localhost:9000/kb-uploads/events/curated/elderberry.png', {
				baseUrl: 'https://assets.example.com/kb-uploads'
			})
		).toBe('https://assets.example.com/kb-uploads/events/curated/elderberry.png');
	});

	it('rewrites legacy bucket-style URLs onto a modern /uploads asset base', () => {
		expect(
			resolveAbsoluteUrl(
				'http://localhost:9000/kb-uploads/logos/funding/native-cultures-fund.png',
				{
					baseUrl: 'https://knowledgebasket.org/uploads'
				}
			)
		).toBe('https://knowledgebasket.org/uploads/logos/funding/native-cultures-fund.png');
	});

	it('rewrites nested legacy local object storage URLs while preserving query strings and hashes', () => {
		const result = rewriteLegacyLocalObjectStorageUrlsInValue(
			{
				hero: {
					imageUrl: 'http://localhost:9000/kb-uploads/homepage/hero.png?version=2#intro'
				},
				gallery: ['http://localhost:9000/kb-uploads/events/curated/elderberry.png'],
				untouched: 'https://knowledgebasket.org'
			},
			{
				baseUrl: 'https://assets.example.com/kb-uploads'
			}
		);

		expect(result.changes).toBe(2);
		expect(result.value).toEqual({
			hero: {
				imageUrl: 'https://assets.example.com/kb-uploads/homepage/hero.png?version=2#intro'
			},
			gallery: ['https://assets.example.com/kb-uploads/events/curated/elderberry.png'],
			untouched: 'https://knowledgebasket.org'
		});
	});

	it('resolves site-relative paths against the canonical origin', () => {
		expect(resolveAbsoluteUrl('/icon-192.png', { origin: 'https://kb.example.com' })).toBe(
			'https://kb.example.com/icon-192.png'
		);
	});

	describe('named legacy hosts', () => {
		const baseUrl = 'https://knowledgebasket.org/uploads';
		const legacyHosts = parseLegacyAssetHosts(
			' Bucket-Prod.up.railway.app, minio.example.org:9000 '
		);

		it('parses a comma or space separated host list', () => {
			expect(legacyHosts).toEqual(['bucket-prod.up.railway.app', 'minio.example.org:9000']);
		});

		it('rewrites /kb-uploads URLs on a named public host to /uploads', () => {
			expect(
				rewriteLegacyLocalObjectStorageUrl(
					'https://bucket-prod.up.railway.app/kb-uploads/events/hero.png?v=2#top',
					{ baseUrl, legacyHosts }
				)
			).toBe('https://knowledgebasket.org/uploads/events/hero.png?v=2#top');
		});

		it('rewrites base-path URLs on a named host with a port', () => {
			expect(
				rewriteLegacyLocalObjectStorageUrl('http://minio.example.org:9000/uploads/logos/a.png', {
					baseUrl,
					legacyHosts
				})
			).toBe('https://knowledgebasket.org/uploads/logos/a.png');
		});

		it('leaves unnamed public hosts and unrelated paths alone', () => {
			for (const url of [
				'https://other-bucket.up.railway.app/kb-uploads/events/hero.png',
				'https://cdn.example.com/kb-uploads/events/hero.png',
				'https://bucket-prod.up.railway.app/private/events/hero.png'
			]) {
				expect(rewriteLegacyLocalObjectStorageUrl(url, { baseUrl, legacyHosts })).toBeNull();
			}
			expect(
				rewriteLegacyLocalObjectStorageUrl(
					'https://bucket-prod.up.railway.app/kb-uploads/events/hero.png',
					{ baseUrl }
				)
			).toBeNull();
		});

		it('rewrites named hosts inside nested values', () => {
			const result = rewriteWithOptions(
				['https://bucket-prod.up.railway.app/kb-uploads/a.png', 'https://cdn.example.com/b.png'],
				{ baseUrl, legacyHosts }
			);
			expect(result).toEqual({
				value: ['https://knowledgebasket.org/uploads/a.png', 'https://cdn.example.com/b.png'],
				changes: 1
			});
		});
	});

	it('redirects incoming /kb-uploads requests to /uploads', () => {
		const call = () =>
			redirectKbUploads({
				params: { path: 'events/my hero.png' },
				url: new URL('https://knowledgebasket.org/kb-uploads/events/my%20hero.png?v=2')
			} as unknown as Parameters<typeof redirectKbUploads>[0]);
		expect(call).toThrowError(
			expect.objectContaining({ status: 308, location: '/uploads/events/my%20hero.png?v=2' })
		);
	});
});
