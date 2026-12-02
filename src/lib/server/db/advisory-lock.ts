import { db } from '$lib/server/db';

export type AdvisoryLockResult<T> = { acquired: true; value: T } | { acquired: false };

/**
 * Run `fn` while holding a Postgres session advisory lock.
 *
 * Session locks belong to one connection, so lock and unlock must run on the
 * same one. A pooled `db.execute` can hand each statement a different
 * connection, which leaves the lock held on an idle pooled connection or
 * unlocks nothing. This reserves one connection for the lock's lifetime; if
 * the process dies, Postgres drops the lock with the connection.
 */
export async function withAdvisoryLock<T>(
	key: string,
	fn: () => Promise<T>
): Promise<AdvisoryLockResult<T>> {
	const reserved = await db.$client.reserve();
	try {
		const [row] = await reserved<
			{ locked: boolean }[]
		>`select pg_try_advisory_lock(hashtext(${key})) as locked`;
		if (!row?.locked) return { acquired: false };

		try {
			return { acquired: true, value: await fn() };
		} finally {
			try {
				await reserved`select pg_advisory_unlock(hashtext(${key}))`;
			} catch {
				// The connection is gone, and its locks went with it.
			}
		}
	} finally {
		reserved.release();
	}
}
