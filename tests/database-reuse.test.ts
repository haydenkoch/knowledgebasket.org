import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { db, withDatabase } from '$lib/server/db';

const connection = async () => (await db.execute(sql`select pg_backend_pid() as id`))[0].id;

it.runIf(Boolean(process.env.DATABASE_URL))(
	'work inside a request shares its connection, and other requests never do',
	async () => {
		const request = () =>
			withDatabase(async () => {
				const own = await connection();
				expect(await withDatabase(connection)).toBe(own);
				await expect(withDatabase(() => Promise.reject(new Error('no file')))).rejects.toThrow(
					'no file'
				);
				expect(await connection()).toBe(own);
				return own;
			});
		const [first, second] = await Promise.all([request(), request()]);
		expect(first).not.toBe(second);
	}
);
