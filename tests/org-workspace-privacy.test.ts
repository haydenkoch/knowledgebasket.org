import { describe, expect, it, vi } from 'vitest';

const inviteRow: Record<string, unknown> = {
	email: 'invitee@example.com',
	role: 'editor',
	organizationName: 'River House',
	token: 'secret-token',
	expiresAt: new Date(Date.now() + 86_400_000),
	inviteeUserId: null,
	inviteeRecorded: true,
	invite: { email: 'invitee@example.com', role: 'editor', token: 'secret-token' }
};

let selected: Record<string, unknown> | undefined;
const chain = {
	select: (fields: Record<string, unknown>) => {
		selected = fields;
		return chain;
	},
	from: () => chain,
	innerJoin: () => chain,
	where: () => chain,
	// Return only the columns the loader asked for, like Postgres would.
	limit: async () => [
		Object.fromEntries(Object.keys(selected ?? {}).map((key) => [key, inviteRow[key]]))
	]
};

vi.mock('../src/lib/server/db', () => ({ db: chain }));
vi.mock('../src/lib/server/events', () => ({
	getEventsByOrganizationIdForWorkspace: async () =>
		['A', 'B', 'C'].map((title) => ({ title, status: 'draft', adminNotes: 'staff only' }))
}));
vi.mock('../src/lib/server/jobs', () => ({ getJobsByOrganizationIdForWorkspace: async () => [] }));
vi.mock('../src/lib/server/toolbox', () => ({
	getResourcesByOrganizationIdForWorkspace: async () => []
}));
vi.mock('../src/lib/server/organization-access', () => ({
	acceptOrganizationInvite: vi.fn(),
	listOrganizationMembers: async () => [
		{ userId: 'u1', userName: 'Owner', userEmail: 'owner@example.com', role: 'owner' },
		{ userId: 'u2', userName: 'Editor', userEmail: 'editor@example.com', role: 'editor' }
	],
	listOrganizationInvites: async () => [
		{ id: 'inv-1', email: 'invitee@example.com', token: 'secret-token', role: 'editor' }
	]
}));

describe('organization workspace page', () => {
	it('sends member and invite counts without emails or invite tokens', async () => {
		const { load } = await import('../src/routes/orgs/[slug]/+page.server');
		const data = (await load({
			parent: async () => ({ organization: { id: 'org-1', slug: 'river-house' } })
		} as never)) as Record<string, unknown>;

		expect(data).toMatchObject({ memberCount: 2, inviteCount: 1, eventCount: 3, jobCount: 0 });
		expect(data.recent).toEqual([
			{ title: 'A', status: 'draft' },
			{ title: 'B', status: 'draft' }
		]);
		const json = JSON.stringify(data);
		expect(json).not.toContain('secret-token');
		expect(json).not.toContain('@example.com');
	});
});

describe('organization invite page', () => {
	const loadInvite = async (email: string) => {
		const { load } = await import('../src/routes/org-invites/[token]/+page.server');
		// Postgres compares the addresses; this stands in for it.
		inviteRow.forThisAccount = email.toLowerCase() === inviteRow.email;
		return load({
			params: { token: 'secret-token' },
			locals: { user: { id: 'u9', email } },
			url: new URL('https://example.com/org-invites/secret-token')
		} as never);
	};

	it('returns only the invite email, role and organization name to the invitee', async () => {
		const data = await loadInvite('Invitee@Example.com');
		expect(data).toEqual({
			closed: null,
			invite: { email: 'invitee@example.com', role: 'editor' },
			organizationName: 'River House'
		});
	});

	it('returns 403 without the invite email to a different signed-in account', async () => {
		const failure = await loadInvite('someone-else@example.com').catch((err) => err);
		expect(failure).toMatchObject({ status: 403 });
		expect(JSON.stringify(failure)).not.toContain('invitee@example.com');
	});
});
