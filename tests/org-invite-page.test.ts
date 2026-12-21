import { beforeEach, describe, expect, it, vi } from 'vitest';

const invite = { email: 'new@example.com', role: 'owner', organizationName: 'River House' };
const select = vi.fn();
vi.mock('$lib/server/db', () => ({ db: { select } }));
vi.mock('$lib/server/organization-access', () => ({ acceptOrganizationInvite: vi.fn() }));

async function open(email: string) {
	const { load } = await import('../src/routes/org-invites/[token]/+page.server');
	return load({
		params: { token: 'secret-token' },
		locals: { user: { id: 'u1', email } },
		url: new URL('https://example.com/org-invites/secret-token')
	} as never);
}

describe('organization invite page', () => {
	beforeEach(() => {
		const limit = async () => [invite];
		select.mockReturnValue({
			from: () => ({ innerJoin: () => ({ where: () => ({ limit }) }) })
		});
	});

	it('opens for the invited account, whatever the letter case', async () => {
		expect(await open('New@Example.com')).toEqual(invite);
	});

	it('never asks the database for the token', async () => {
		await open('new@example.com');
		expect(Object.keys(select.mock.lastCall![0])).toEqual(['email', 'role', 'organizationName']);
	});

	it('does not reveal the invited email to another account', async () => {
		const failure = await open('other@example.com').catch((e) => e);
		expect(failure.status).toBe(403);
		expect(JSON.stringify(failure)).not.toContain('new@example.com');
	});
});
