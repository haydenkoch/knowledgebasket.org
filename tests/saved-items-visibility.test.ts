import { describe, expect, it, vi } from 'vitest';

const bookmarkRows = [
	{ id: 'b1', userId: 'u1', itemType: 'funding', itemId: 'fund-live' },
	{ id: 'b2', userId: 'u1', itemType: 'funding', itemId: 'fund-pending' },
	{ id: 'b3', userId: 'u1', itemType: 'event', itemId: 'event-cancelled' }
];

const items: Record<string, Record<string, unknown>> = {
	'fund-live': {
		id: 'fund-live',
		status: 'published',
		adminNotes: 'internal',
		submitterEmail: 'a@b.c'
	},
	'fund-pending': { id: 'fund-pending', status: 'pending', adminNotes: 'internal' },
	'event-cancelled': {
		id: 'event-cancelled',
		status: 'cancelled',
		publishedAt: '2026-01-01T00:00:00.000Z',
		reviewedById: 'admin-1'
	}
};

let nextRows: unknown[] = bookmarkRows;
const chain = {
	select: () => chain,
	from: () => chain,
	innerJoin: () => chain,
	where: () => chain,
	orderBy: async () => nextRows
};

vi.mock('../src/lib/server/db', () => ({ db: chain }));
vi.mock('../src/lib/server/funding', () => ({ getFundingById: async (id: string) => items[id] }));
vi.mock('../src/lib/server/events', () => ({ getEventById: async (id: string) => items[id] }));
vi.mock('../src/lib/server/jobs', () => ({ getJobById: async () => null }));
vi.mock('../src/lib/server/red-pages', () => ({ getBusinessById: async () => null }));
vi.mock('../src/lib/server/toolbox', () => ({ getResourceById: async () => null }));

describe('saved items', () => {
	it('drops unpublished items and strips moderation fields from the rest', async () => {
		nextRows = bookmarkRows;
		const { getUserBookmarks } = await import('../src/lib/server/personalization');
		const saved = await getUserBookmarks('u1');

		expect(saved.map((entry) => entry.item?.id)).toEqual(['fund-live', 'event-cancelled']);
		for (const entry of saved) {
			expect(entry.item).not.toHaveProperty('adminNotes');
			expect(entry.item).not.toHaveProperty('submitterEmail');
			expect(entry.item).not.toHaveProperty('reviewedById');
		}
	});

	it('omits organization verification notes from followed organizations', async () => {
		nextRows = [
			{
				followedAt: new Date('2026-01-01T00:00:00.000Z'),
				organization: {
					id: 'org-1',
					name: 'River House',
					verificationNotes: 'Checked against tribal roll',
					verifiedById: 'admin-1'
				}
			}
		];
		const { getFollowedOrganizations } = await import('../src/lib/server/personalization');
		const [follow] = await getFollowedOrganizations('u1');
		expect(follow.organization).toEqual({ id: 'org-1', name: 'River House' });
	});
});
