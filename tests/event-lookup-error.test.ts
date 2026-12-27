import { expect, it, vi } from 'vitest';

vi.mock('$lib/server/db', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/server/db')>();
	return {
		...real,
		db: new Proxy(real.db, {
			get(target, property) {
				if (property === 'select') {
					return () => {
						throw new Error('connection timed out');
					};
				}
				return Reflect.get(target, property);
			}
		})
	};
});

// A slow or unreachable database is not "this event does not exist": the page
// used to answer 404 (which caches and tells search engines to drop the URL).
it('a database failure while loading an event is an error, not "not found"', async () => {
	const { getEventBySlug } = await import('$lib/server/events');
	await expect(getEventBySlug('any-event')).rejects.toThrow('connection timed out');
});
