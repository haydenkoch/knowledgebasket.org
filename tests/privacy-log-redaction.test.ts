import { afterEach, describe, expect, it, vi } from 'vitest';
import { DrizzleQueryError } from 'drizzle-orm/errors';

const SECRET = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

// Every query fails the way drizzle does: with its parameters in the message.
const failingQuery: unknown = new Proxy(() => {}, {
	get: (_target, prop) =>
		prop === 'then'
			? (_resolve: unknown, reject: (error: unknown) => void) =>
					reject(
						new DrizzleQueryError(
							'select * from "user" where id = $1',
							[SECRET],
							new Error('relation does not exist')
						)
					)
			: () => failingQuery
});
vi.mock('$lib/server/db', () => ({ db: failingQuery }));
vi.mock('$env/dynamic/private', () => ({ env: {} }));

afterEach(() => vi.restoreAllMocks());

describe('privacy dashboard query failures', () => {
	it('fail the page, and log the failure without the query parameters', async () => {
		const logged: string[] = [];
		for (const method of ['log', 'warn', 'error'] as const) {
			vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
				logged.push(args.map((arg) => (arg instanceof Error ? arg.stack : String(arg))).join(' '));
			});
		}
		const { getPrivacyDashboard } = await import('../src/lib/server/privacy');

		await expect(getPrivacyDashboard('user-1')).rejects.toThrow();

		const text = logged.join('\n');
		expect(text).toContain('privacy requests');
		expect(text).not.toContain(SECRET);
	});
});
