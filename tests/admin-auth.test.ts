import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startDevServer } from './helpers/dev-server';

let server: Awaited<ReturnType<typeof startDevServer>>;

describe('admin request protection', () => {
	beforeAll(async () => {
		server = await startDevServer(4175);
	});

	afterAll(async () => {
		await server?.stop();
	});

	it('redirects unauthenticated admin page loads to login', async () => {
		const response = await fetch(`${server.baseUrl}/admin/funding`, {
			redirect: 'manual'
		});

		expect(response.status).toBe(303);
		expect(response.headers.get('location')).toContain('/auth/login?redirect=%2Fadmin%2Ffunding');
		// Kept by the browser, it would ask someone who has signed in since to sign in again.
		expect(response.headers.get('cache-control')).toContain('no-store');
	});

	it('blocks unauthenticated admin actions before mutation logic runs', async () => {
		const response = await fetch(`${server.baseUrl}/admin/funding?/bulkDelete`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded'
			},
			body: new URLSearchParams({ ids: 'demo-id' })
		});

		expect(response.status).toBe(401);
		expect(await response.json()).toEqual({ error: 'Authentication required' });
	});

	it('blocks unauthenticated admin funding create actions', async () => {
		const response = await fetch(`${server.baseUrl}/admin/funding/new`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded'
			},
			body: new URLSearchParams({ title: 'Test funding', funderName: 'Funder' })
		});

		expect(response.status).toBe(401);
		expect(await response.json()).toEqual({ error: 'Authentication required' });
	});

	it('blocks unauthenticated admin funding moderation actions', async () => {
		const response = await fetch(`${server.baseUrl}/admin/funding/demo-id?/reject`, {
			method: 'POST'
		});

		expect(response.status).toBe(401);
		expect(await response.json()).toEqual({ error: 'Authentication required' });
	});

	// SvelteKit matches the decoded path, so the guard must not trust the raw one.
	it.each(['/%61dmin/jobs', '/%61%64min/users'])('guards the encoded path %s', async (path) => {
		const page = await fetch(`${server.baseUrl}${path}`, { redirect: 'manual' });
		expect(page.status).toBe(303);
		expect(page.headers.get('location')).toContain('/auth/login');

		// This parameter tells SvelteKit to skip the layout load that also checks access.
		const data = await fetch(`${server.baseUrl}${path}/__data.json?x-sveltekit-invalidated=001`, {
			redirect: 'manual'
		});
		const body = await data.text();
		expect(body).not.toContain('"type":"data"');
		expect(body).toContain('/auth/login');
	});

	it('blocks admin actions sent to an encoded path', async () => {
		const response = await fetch(`${server.baseUrl}/%61dmin/jobs?/bulkDelete`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded'
			},
			body: new URLSearchParams({ ids: '00000000-0000-0000-0000-000000000000' })
		});

		expect(response.status).toBe(401);
		expect(await response.json()).toEqual({ error: 'Authentication required' });
	});

	it('tells a form on an open page that its session ended', async () => {
		const response = await fetch(`${server.baseUrl}/admin/jobs?/bulkDelete`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
				'x-sveltekit-action': 'true'
			},
			body: new URLSearchParams({ ids: '00000000-0000-0000-0000-000000000000' })
		});

		expect(response.status).toBe(401);
		// Without a type, SvelteKit's forms treat the answer as a success.
		expect(await response.json()).toEqual({
			type: 'error',
			error: { message: expect.stringContaining('signed out') }
		});
	});
});
