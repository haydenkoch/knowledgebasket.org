import { describe, expect, it, vi } from 'vitest';

let nextRows: unknown[] = [];
const chain = {
	select: () => chain,
	from: () => chain,
	innerJoin: () => chain,
	where: () => chain,
	orderBy: async () => nextRows
};

vi.mock('../src/lib/server/db', () => ({ db: chain }));

describe('saved items', () => {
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
