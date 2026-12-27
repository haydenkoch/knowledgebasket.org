import { load } from 'cheerio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startDevServer } from './helpers/dev-server';

let server: Awaited<ReturnType<typeof startDevServer>>;

const pages = [
	['/auth/login', 'Sign in'],
	['/auth/register', 'Create your account'],
	['/auth/forgot-password', 'Reset your password'],
	['/auth/reset-password?token=made-up-token', 'Set a new password'],
	['/auth/verify-email?email=visitor%40example.com', 'Check your email'],
	['/auth/unauthorized', 'Access denied']
] as const;

describe('sign-in pages: heading and description', () => {
	beforeAll(async () => {
		server = await startDevServer(56231);
	});

	afterAll(async () => {
		await server?.stop();
	});

	it.each(pages)('%s has one main heading and a description', async (path, heading) => {
		const response = await fetch(`${server.baseUrl}${path}`, { redirect: 'manual' });
		expect(response.status).toBe(200);
		const $ = load(await response.text());

		// One <h1>, so screen readers and search tools get a single page heading.
		expect($('h1').length).toBe(1);
		expect($('h1').text().trim()).toBe(heading);

		const descriptions = $('meta[name="description"]');
		expect(descriptions.length).toBe(1);
		expect((descriptions.attr('content') ?? '').trim().length).toBeGreaterThan(20);

		// The sign-in layout keeps every one of these pages out of search results.
		const robots = $('meta[name="robots"]');
		expect(robots.length).toBe(1);
		expect(robots.attr('content')).toBe('noindex,nofollow');
	});
});
