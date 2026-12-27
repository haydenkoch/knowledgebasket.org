import postgres from 'postgres';
import { env } from '$env/dynamic/private';

export type AdvisoryLockResult<T> = { acquired: true; value: T } | { acquired: false };

export type AdvisoryLockHandle = {
	/**
	 * Throws `AdvisoryLockLostError` when the lock's connection has dropped.
	 * Postgres releases a session lock with its connection, so work that
	 * continues past that point is no longer exclusive. Call it before
	 * starting a write phase.
	 */
	assertHeld: () => Promise<void>;
};

export class AdvisoryLockLostError extends Error {
	constructor(key: string) {
		super(`Lost the advisory lock "${key}" before the work finished.`);
		this.name = 'AdvisoryLockLostError';
	}
}

/**
 * Run `fn` while holding a Postgres session advisory lock.
 *
 * Session locks belong to one connection, so lock, checks and unlock must run
 * on the same one. Each lock gets its own single-connection client rather than
 * a reserved connection from the app pool:
 *
 * - Reserved app-pool connections can starve the pool. Enough concurrent lock
 *   holders could reserve every connection while their own queries wait for
 *   one, and nothing would ever finish.
 * - postgres-js cannot recover a reserved connection after it drops. Later
 *   queries, and `release()`, write to a closed socket and crash the process.
 *   A one-connection client simply reconnects on its next query.
 *
 * If the process dies, Postgres drops the lock with the connection.
 */
export async function withAdvisoryLock<T>(
	key: string,
	fn: (lock: AdvisoryLockHandle) => Promise<T>
): Promise<AdvisoryLockResult<T>> {
	if (!env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
	if (new URL(env.DATABASE_URL).hostname.includes('-pooler.')) {
		throw new Error('Ingestion needs a direct Neon connection for session advisory locks.');
	}
	// A socket can close between dispatching a query and receiving its reply.
	// In that case the pending query alone may never report the lost session.
	const closed = Promise.withResolvers<null>();
	const client = postgres(env.DATABASE_URL, {
		max: 1,
		connect_timeout: 30,
		fetch_types: false,
		onnotice: () => {},
		onclose: () => closed.resolve(null)
	});

	try {
		const rows = await Promise.race([
			closed.promise,
			client<{ locked: boolean; pid: number }[]>`
			select pg_try_advisory_lock(hashtext(${key})) as locked, pg_backend_pid() as pid
		`
		]);
		if (!rows) throw new AdvisoryLockLostError(key);
		const [row] = rows;
		if (!row?.locked) return { acquired: false };

		// After a drop, the client's next query opens a new session, so a query
		// that succeeds does not prove the lock survived. The backend pid does:
		// a new session has a new pid and holds no locks.
		const lockPid = row.pid;
		const lock: AdvisoryLockHandle = {
			assertHeld: async () => {
				let pid: number | undefined;
				try {
					const result = await Promise.race([
						closed.promise,
						client<{ pid: number }[]>`select pg_backend_pid() as pid`
					]);
					pid = result?.[0]?.pid;
				} catch {
					throw new AdvisoryLockLostError(key);
				}
				if (pid !== lockPid) throw new AdvisoryLockLostError(key);
			}
		};

		try {
			return { acquired: true, value: await fn(lock) };
		} finally {
			try {
				// On a replacement session this unlocks nothing and returns false.
				await Promise.race([closed.promise, client`select pg_advisory_unlock(hashtext(${key}))`]);
			} catch {
				// The connection is gone, and its locks went with it.
			}
		}
	} finally {
		await client.end({ timeout: 5 });
	}
}
