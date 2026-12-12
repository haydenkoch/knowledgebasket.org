import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { withAdvisoryLock } from '$lib/server/db/advisory-lock';
const tag = randomUUID();
it.skipIf(!process.env.DATABASE_URL)(
	'refuses a second holder and releases the lock afterwards, even on error',
	async () => {
		const key = `${tag}:lock`;
		const inner = await withAdvisoryLock(key, () => withAdvisoryLock(key, async () => 'nested'));
		// The nested call runs on a different connection, so it must be refused.
		expect(inner).toEqual({ acquired: true, value: { acquired: false } });

		await expect(
			withAdvisoryLock(key, async () => {
				throw new Error('boom');
			})
		).rejects.toThrow('boom');

		expect(await withAdvisoryLock(key, async () => 'again')).toEqual({
			acquired: true,
			value: 'again'
		});
	}
);
