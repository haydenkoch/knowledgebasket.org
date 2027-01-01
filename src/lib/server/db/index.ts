import { AsyncLocalStorage } from 'node:async_hooks';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';
import { env } from '$env/dynamic/private';

/** A list as Postgres writes it: {plain,"with, comma","a \"quote\""}. Drizzle sends its own as text. */
function toList(value: string | string[]) {
	if (typeof value === 'string') return value;
	return `{${value.map((item) => `"${item.replace(/["\\]/g, '\\$&')}"`).join(',')}}`;
}

function fromList(text: string) {
	return Array.from(text.matchAll(/"((?:[^"\\]|\\.)*)"|[^{},]+/gs), ([plain, quoted]) =>
		quoted === undefined ? plain : quoted.replace(/\\(.)/gs, '$1')
	);
}

// Postgres numbers its built-in types: 1009 is a list of text, 2951 a list of ids.
const listTypes: Record<string, postgres.PostgresType> = {
	list: { to: 1009, from: [1009, 2951], serialize: toList, parse: fromList }
};

function connect() {
	if (!env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
	const client = postgres(env.DATABASE_URL, {
		max: 3,
		prepare: false,
		// Looking up every array type costs each new connection a round trip, so the two that hold
		// free text or ids are named here. Drizzle reads the lists of fixed choices itself.
		fetch_types: false,
		types: listTypes
	});
	return drizzle(client, { schema });
}

type Database = ReturnType<typeof connect>;
const databases = new AsyncLocalStorage<Database>();

// TCP sockets belong to one Worker invocation. Keep all of a request's queries
// (including interactive Better Auth transactions) on its own small pool. A call inside another
// shares its pool, so it must finish before the outer one does.
export async function withDatabase<T>(run: () => Promise<T>): Promise<T> {
	if (databases.getStore()) return run();
	const database = connect();
	try {
		return await databases.run(database, run);
	} finally {
		await database.$client.end({ timeout: 2 });
	}
}

// Scripts and tests outside the Worker have a process lifetime.
let local: Database | undefined;
export const db = new Proxy({} as Database, {
	get(_, property) {
		let database = databases.getStore();
		if (!database) {
			if (globalThis.navigator?.userAgent === 'Cloudflare-Workers') {
				throw new Error('Database accessed outside a Worker invocation');
			}
			database = local ??= connect();
		}
		const value = Reflect.get(database, property);
		return typeof value === 'function' ? value.bind(database) : value;
	}
});

export type DbExecutor = Pick<Database, 'select' | 'insert' | 'update' | 'delete'>;
