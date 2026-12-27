import { describe, expect, it } from 'vitest';
import { isHttpError } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';

// The directory pages (organizations, venues, and the claims decided there), the users and
// privacy pages, and every settings page but the homepage are for site admins. A moderator
// gets a 403 on the page and on every form action, before any database work.

type RouteModule = {
	load?: (event: unknown) => unknown;
	actions?: Record<string, (event: unknown) => unknown>;
};

const modules = import.meta.glob<RouteModule>([
	'/src/routes/admin/organizations/**/+page.server.ts',
	'/src/routes/admin/venues/**/+page.server.ts',
	'/src/routes/admin/users/+page.server.ts',
	'/src/routes/admin/privacy/+page.server.ts',
	'/src/routes/admin/settings/*/+page.server.ts',
	'!/src/routes/admin/settings/homepage/+page.server.ts'
]);

const moderator = { id: 'moderator-1', role: 'moderator', email: 'm@example.com' };

async function thrown(run: () => unknown): Promise<unknown> {
	try {
		await run();
	} catch (error) {
		return error;
	}
	return undefined;
}

describe('admin-only pages refuse moderators', () => {
	it('covers the directory, users, privacy and settings pages', () => {
		expect(Object.keys(modules).length).toBe(10);
	});

	it('every load and form action answers a moderator with 403', async () => {
		for (const [file, importModule] of Object.entries(modules)) {
			const mod = await importModule();
			const url = new URL('http://localhost/admin/x');
			const params = { id: randomUUID() };
			expect(mod.load, file).toBeTypeOf('function');
			const loaded = await thrown(() => mod.load!({ locals: { user: moderator }, url, params }));
			expect(isHttpError(loaded) && loaded.status, file).toBe(403);
			for (const [name, action] of Object.entries(mod.actions ?? {})) {
				const result = await thrown(() =>
					action({
						locals: { user: moderator },
						url,
						params,
						request: new Request(`http://localhost/admin/x?/${name}`, {
							method: 'POST',
							body: new URLSearchParams({ id: randomUUID(), userId: randomUUID() })
						})
					})
				);
				expect(isHttpError(result) && result.status, `${file} ${name}`).toBe(403);
			}
		}
	});
});
