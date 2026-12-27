import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	canViewItemDetail,
	INTERNAL_ITEM_FIELDS,
	toPublicItem,
	toPublicOrganization
} from '$lib/server/public-item';

const getFundingBySlug = vi.fn();
const getEventBySlugOrIcalId = vi.fn();
const isBookmarked = vi.fn(async () => false);
const toggleBookmark = vi.fn();

vi.mock('../src/lib/server/funding', () => ({ getFundingBySlug }));
vi.mock('../src/lib/server/events', () => ({
	getEventBySlugOrIcalId,
	getRelatedEvents: vi.fn(async () => []),
	getRedirectToSlug: vi.fn(async () => null)
}));
vi.mock('../src/lib/server/personalization', () => ({
	isBookmarked,
	toggleBookmark
}));

const moderatedItem = {
	id: 'fund-1',
	slug: 'water-grant',
	title: 'Water grant',
	coil: 'funding',
	status: 'published',
	adminNotes: 'Called the funder, waiting on reply',
	rejectionReason: 'Duplicate',
	rejectedAt: '2026-01-01T00:00:00.000Z',
	reviewedById: 'user-admin',
	reviewedAt: '2026-01-02T00:00:00.000Z',
	submittedById: 'user-submitter',
	submitterName: 'Pat Example',
	submitterEmail: 'pat@example.com'
};

describe('toPublicItem', () => {
	it('removes every moderation and submitter field and keeps the rest', () => {
		const result = toPublicItem(moderatedItem) as Record<string, unknown>;
		for (const key of INTERNAL_ITEM_FIELDS) expect(result).not.toHaveProperty(key);
		expect(result).toMatchObject({ id: 'fund-1', slug: 'water-grant', status: 'published' });
	});

	it('hides event contacts, which the submission form promises not to publish', () => {
		const contact = { contactEmail: 'pat@example.com', contactName: 'Pat', contactPhone: '555' };
		expect(toPublicItem({ id: 'e1', coil: 'events', ...contact })).toEqual({
			id: 'e1',
			coil: 'events'
		});
	});

	it('keeps only the funding contact email, the one the page shows', () => {
		const contact = { contactEmail: 'pat@example.com', contactName: 'Pat', contactPhone: '555' };
		expect(toPublicItem({ id: 'f1', coil: 'funding', ...contact })).toEqual({
			id: 'f1',
			coil: 'funding',
			contactEmail: 'pat@example.com'
		});
	});

	it('hides a job street address and ZIP but keeps a business address', () => {
		const place = { address: '1 River Rd', city: 'Hoopa', state: 'CA', zip: '95546' };
		expect(toPublicItem({ id: 'j1', coil: 'jobs', ...place })).toEqual({
			id: 'j1',
			coil: 'jobs',
			city: 'Hoopa',
			state: 'CA'
		});
		expect(toPublicItem({ id: 'r1', coil: 'redpages', ...place })).toMatchObject(place);
	});

	it('does not mutate the item it was given', () => {
		const input = { ...moderatedItem };
		toPublicItem(input);
		expect(input.adminNotes).toBe(moderatedItem.adminNotes);
	});
});

describe('toPublicOrganization', () => {
	it('removes verification bookkeeping and keeps public profile fields', () => {
		const result = toPublicOrganization({
			id: 'org-1',
			name: 'River House',
			verified: true,
			verificationNotes: 'Checked against tribal roll',
			verifiedById: 'admin-1'
		});
		expect(result).toEqual({ id: 'org-1', name: 'River House', verified: true });
	});
});

describe('canViewItemDetail', () => {
	it.each(['published', undefined])('lets anyone open %s items', (status) => {
		expect(canViewItemDetail({ status }, null)).toBe(true);
	});

	it.each(['cancelled', 'closed'])('shows a %s item only if it was published first', (status) => {
		expect(canViewItemDetail({ status, publishedAt: '2026-01-01T00:00:00.000Z' }, null)).toBe(true);
		expect(canViewItemDetail({ status, publishedAt: null }, null)).toBe(false);
		expect(
			canViewItemDetail({ status: 'cancelled' }, { id: 'u1', role: 'moderator' } as never)
		).toBe(true);
	});

	it.each(['draft', 'pending', 'rejected'])(
		'hides %s items from visitors and members',
		(status) => {
			expect(canViewItemDetail({ status }, null)).toBe(false);
			expect(canViewItemDetail({ status }, { id: 'u1', role: 'contributor' } as never)).toBe(false);
		}
	);

	it.each(['moderator', 'admin'])('lets a %s preview unpublished items', (role) => {
		expect(canViewItemDetail({ status: 'pending' }, { id: 'u1', role } as never)).toBe(true);
	});
});

describe('funding detail route', () => {
	beforeEach(() => vi.clearAllMocks());

	const loadFor = async (user: unknown) => {
		const mod = await import('../src/routes/funding/[slug]/+page.server');
		return mod.load({
			params: { slug: 'water-grant' },
			url: new URL('http://localhost/funding/water-grant'),
			locals: { user }
		} as never);
	};

	it('returns 404 for a pending item to a signed-out visitor', async () => {
		getFundingBySlug.mockResolvedValue({ ...moderatedItem, status: 'pending' });
		await expect(loadFor(null)).rejects.toMatchObject({ status: 404 });
	});

	it('keeps a closed listing reachable so old links explain it closed', async () => {
		getFundingBySlug.mockResolvedValue({
			...moderatedItem,
			status: 'closed',
			publishedAt: '2026-01-01T00:00:00.000Z'
		});
		const result = await loadFor(null);
		expect(result.item).toMatchObject({ slug: 'water-grant', status: 'closed' });
	});

	it('still renders a pending item for an admin preview', async () => {
		getFundingBySlug.mockResolvedValue({ ...moderatedItem, status: 'pending' });
		const result = await loadFor({ id: 'admin-1', role: 'admin' });
		expect(result.item.slug).toBe('water-grant');
	});
});

describe('event bookmark action', () => {
	beforeEach(() => vi.clearAllMocks());

	const bookmarkAs = async (user: unknown) => {
		const mod = await import('../src/routes/events/[slug]/+page.server');
		return mod.actions.toggleBookmark({
			params: { slug: 'draft-gathering' },
			locals: { user }
		} as never);
	};

	it('refuses to bookmark an unpublished event for a contributor', async () => {
		getEventBySlugOrIcalId.mockResolvedValue({ id: 'event-1', status: 'pending' });
		const result = await bookmarkAs({ id: 'u1', role: 'contributor' });
		expect(result).toMatchObject({ status: 404 });
		expect(toggleBookmark).not.toHaveBeenCalled();
	});

	it('bookmarks a published event', async () => {
		getEventBySlugOrIcalId.mockResolvedValue({ id: 'event-1', status: 'published' });
		await expect(bookmarkAs({ id: 'u1', role: 'contributor' })).resolves.toEqual({
			success: true
		});
		expect(toggleBookmark).toHaveBeenCalledWith('u1', 'event', 'event-1');
	});
});

describe('organization overview page', () => {
	it('sends counts, never invite tokens or member emails', async () => {
		const none = vi.fn(async () => []);
		vi.doMock('../src/lib/server/events', () => ({ getEventsByOrganizationIdForWorkspace: none }));
		vi.doMock('../src/lib/server/jobs', () => ({ getJobsByOrganizationIdForWorkspace: none }));
		vi.doMock('../src/lib/server/toolbox', () => ({
			getResourcesByOrganizationIdForWorkspace: none
		}));
		vi.doMock('../src/lib/server/organization-access', () => ({
			listOrganizationMembers: async () => [{ userEmail: 'owner@example.com' }],
			listOrganizationInvites: async () => [{ token: 'secret-token', email: 'new@example.com' }]
		}));
		vi.resetModules();
		const { load } = await import('../src/routes/orgs/[slug]/+page.server');
		const result = await load({ parent: async () => ({ organization: { id: 'o1' } }) } as never);
		expect(result).toMatchObject({ memberCount: 1, inviteCount: 1 });
		expect(JSON.stringify(result)).not.toMatch(/secret-token|example\.com/);
	});
});
