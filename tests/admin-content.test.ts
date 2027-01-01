import { describe, expect, it } from 'vitest';
import {
	buildModerationFields,
	detailsCanWait,
	parseSocialLinks,
	validateDateOrder,
	validateHttpUrl,
	validateNumberOrder
} from '../src/lib/server/admin-content';
import { newListingState } from '../src/lib/server/publication';

describe('admin content helpers', () => {
	it('normalizes moderation transitions for publish, reject, and cancel states', () => {
		const current = {
			publishedAt: '2026-04-01T12:00:00.000Z',
			rejectedAt: '2026-03-29T12:00:00.000Z',
			rejectionReason: 'Old reason',
			cancelledAt: '2026-03-30T12:00:00.000Z',
			reviewedById: 'reviewer-1'
		};

		const published = buildModerationFields(current, {
			status: 'published',
			reviewerId: 'reviewer-2'
		});
		expect(published).toMatchObject({
			status: 'published',
			rejectedAt: null,
			rejectionReason: null,
			cancelledAt: null,
			reviewedById: 'reviewer-2'
		});

		const rejected = buildModerationFields(current, {
			status: 'rejected',
			reviewerId: 'reviewer-3',
			rejectionReason: 'Needs more detail'
		});
		expect(rejected).toMatchObject({
			status: 'rejected',
			publishedAt: null,
			rejectionReason: 'Needs more detail',
			cancelledAt: null,
			reviewedById: 'reviewer-3'
		});

		const cancelled = buildModerationFields(current, {
			status: 'cancelled',
			allowCancelled: true,
			preservePublishedOnCancel: true
		});
		expect(cancelled).toMatchObject({
			status: 'cancelled',
			rejectedAt: null,
			rejectionReason: null
		});
		expect(cancelled.publishedAt).toBeInstanceOf(Date);
	});

	it('captures invalid URLs, inverted dates, and inverted numeric ranges', () => {
		const issues: string[] = [];

		validateHttpUrl(issues, 'ftp://example.com/file', 'Bad URL');
		validateDateOrder(
			issues,
			new Date('2026-04-12T00:00:00.000Z'),
			new Date('2026-04-10T00:00:00.000Z'),
			'Bad dates'
		);
		validateNumberOrder(issues, 5000, 1000, 'Bad range');

		expect(issues).toEqual(['Bad URL', 'Bad dates', 'Bad range']);
	});
});

const formOf = (values: Record<string, string>) => {
	const form = new FormData();
	for (const [name, value] of Object.entries(values)) form.set(name, value);
	return form;
};

it('lets details wait in a draft and when a save takes a listing off the site', () => {
	const canWait = (loadedStatus: string, status: string) =>
		detailsCanWait(formOf({ loadedStatus, status }));
	expect(canWait('published', 'draft')).toBe(true);
	expect(canWait('published', 'rejected')).toBe(true);
	expect(canWait('published', 'published')).toBe(false);
	expect(canWait('', 'draft')).toBe(true);
	expect(canWait('draft', 'draft')).toBe(true);
	expect(canWait('draft', 'published')).toBe(false);
	expect(canWait('draft', 'pending')).toBe(false);
});

it('publishes from an Add page only when the listing has what it needs', () => {
	const resource = { title: 'Water rights guide', status: 'published', contentMode: 'link' };
	const url = 'https://example.com/guide';
	expect(newListingState('toolbox', formOf(resource), 'staff').issue).toBe(
		'Add a valid resource link.'
	);
	expect(
		newListingState('toolbox', formOf({ ...resource, externalUrl: url }), 'staff')
	).toMatchObject({ issue: undefined, fields: { status: 'published', reviewedById: 'staff' } });
	expect(newListingState('toolbox', formOf({ ...resource, status: 'draft' }), 'staff')).toEqual({
		issue: undefined,
		fields: { status: 'draft', publishedAt: undefined, reviewedById: undefined }
	});
});

describe('social links', () => {
	const read = (text: string) => {
		const issues: string[] = [];
		const form = new FormData();
		form.set('socialLinks', text);
		return { links: parseSocialLinks(issues, form, 'socialLinks'), issues };
	};

	it('names a pasted address after its site and keeps given names', () => {
		expect(
			read(
				'https://www.instagram.com/tribe\nfacebook.com/tribe\nhttps://youtu.be/abc\nhttps://x.com/tribe\n\nShop: https://facebook.com/shop\nlinkedin: linkedin.com/company/a'
			)
		).toEqual({
			links: {
				instagram: 'https://www.instagram.com/tribe',
				facebook: 'https://facebook.com/tribe',
				youtube: 'https://youtu.be/abc',
				x: 'https://x.com/tribe',
				shop: 'https://facebook.com/shop',
				linkedin: 'https://linkedin.com/company/a'
			},
			issues: []
		});
	});

	it('says which line it cannot read instead of dropping it', () => {
		for (const line of ['@tribe', 'instagram', 'instagram: @tribe', 'shop: javascript:alert(1)'])
			expect(read(line)).toEqual({
				links: {},
				issues: [`Check the social link “${line}”. Paste its full web address.`]
			});
	});

	it('asks for another name when two links share one', () => {
		const { links, issues } = read('https://facebook.com/a\nhttps://facebook.com/b');
		expect(links).toEqual({ facebook: 'https://facebook.com/a' });
		expect(issues).toHaveLength(1);
	});
});
