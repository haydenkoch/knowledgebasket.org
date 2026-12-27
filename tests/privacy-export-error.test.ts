import { expect, it, vi } from 'vitest';

// Any query built from this fails when awaited, like a dropped connection.
const failingQuery: unknown = new Proxy(() => failingQuery, {
	get(_target, property) {
		if (property === 'then') {
			return (_ok: unknown, fail: (error: Error) => void) =>
				fail(new Error('connection timed out'));
		}
		return () => failingQuery;
	}
});

vi.mock('$lib/server/db', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/server/db')>();
	return {
		...real,
		db: new Proxy(real.db, {
			get(target, property) {
				if (property === 'select') return () => failingQuery;
				return Reflect.get(target, property);
			}
		})
	};
});

// The export is the member's legal copy of their data. When the database could
// not be read it used to return `user: null` and empty lists as a finished
// download, and the route then logged the request as fulfilled.
it('a privacy export fails when the database cannot be read', async () => {
	const { exportUserPrivacyBundle } = await import('$lib/server/privacy');
	await expect(exportUserPrivacyBundle('user-1')).rejects.toThrow('connection timed out');
});
