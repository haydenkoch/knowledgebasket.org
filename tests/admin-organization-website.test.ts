import { beforeEach, describe, expect, it, vi } from 'vitest';

// The organization service stores a non-web website as empty. The admin forms must
// refuse it with a message instead, so staff do not lose the value without knowing.

const organizations = vi.hoisted(() => ({
	createOrganization: vi.fn(),
	updateOrganization: vi.fn()
}));
vi.mock('$lib/server/organizations', () => organizations);

const admin = { id: 'admin-1', role: 'admin', email: 'a@example.com' };

function event(action: string, website: string) {
	const body = new FormData();
	body.set('name', 'Test organization');
	body.set('website', website);
	body.set('aliases', 'First Nations, Inc.\r\nFNI\r\n\r\nFNI');
	return {
		locals: { user: admin },
		params: { id: 'org-1' },
		url: new URL(`http://localhost/admin/organizations?/${action}`),
		request: new Request(`http://localhost/admin/organizations?/${action}`, {
			method: 'POST',
			body
		})
	};
}

describe('admin organization forms check the website', () => {
	beforeEach(() => vi.clearAllMocks());

	it.each([
		['/src/routes/admin/organizations/+page.server.ts', 'createOrganization'],
		['/src/routes/admin/organizations/[id]/+page.server.ts', 'updateOrganization']
	] as const)('%s %s refuses a non-web address with a message', async (file, action) => {
		const mod = await import(/* @vite-ignore */ file);
		const result = await mod.actions[action](event(action, 'javascript:alert(1)'));
		expect(result?.status).toBe(400);
		expect(result?.data?.error).toBe('Website must start with http:// or https://.');
		expect(organizations[action]).not.toHaveBeenCalled();

		if (action === 'createOrganization') {
			organizations.createOrganization.mockResolvedValue({ id: 'org-1' });
			await expect(
				mod.actions[action](event(action, ' https://example.org '))
			).rejects.toMatchObject({ status: 303, location: '/admin/organizations/org-1' });
		} else {
			organizations.updateOrganization.mockResolvedValue({ id: 'org-1' });
			await mod.actions[action](event(action, ' https://example.org '));
		}
		expect(organizations[action]).toHaveBeenCalledWith(
			...(action === 'updateOrganization' ? ['org-1'] : []),
			expect.objectContaining({ website: 'https://example.org' }),
			...(action === 'updateOrganization' ? [expect.any(Date), { nameOnListings: true }] : [])
		);
	});

	it('keeps the commas in other names, one name per line', async () => {
		const { actions } = await import('../src/routes/admin/organizations/[id]/+page.server');
		organizations.updateOrganization.mockResolvedValue({ id: 'org-1' });
		await actions.updateOrganization(event('updateOrganization', '') as never);
		expect(organizations.updateOrganization).toHaveBeenCalledWith(
			'org-1',
			expect.objectContaining({ aliases: ['First Nations, Inc.', 'FNI'] }),
			expect.any(Date),
			{ nameOnListings: true }
		);
	});
});
