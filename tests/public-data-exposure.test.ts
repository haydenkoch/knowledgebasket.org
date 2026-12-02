import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canViewItemDetail, INTERNAL_ITEM_FIELDS, toPublicItem } from '$lib/server/public-item';

const getFundingBySlug = vi.fn();
const isBookmarked = vi.fn(async () => false);

vi.mock('../src/lib/server/funding', () => ({ getFundingBySlug }));
vi.mock('../src/lib/server/personalization', () => ({
	isBookmarked,
	toggleBookmark: vi.fn()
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

	it('does not mutate the item it was given', () => {
		const input = { ...moderatedItem };
		toPublicItem(input);
		expect(input.adminNotes).toBe(moderatedItem.adminNotes);
	});
});

describe('canViewItemDetail', () => {
	it.each(['published', 'cancelled', undefined])('lets anyone open %s items', (status) => {
		expect(canViewItemDetail({ status }, null)).toBe(true);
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

	it('still renders a pending item for an admin preview', async () => {
		getFundingBySlug.mockResolvedValue({ ...moderatedItem, status: 'pending' });
		const result = await loadFor({ id: 'admin-1', role: 'admin' });
		expect(result.item.slug).toBe('water-grant');
	});
});
