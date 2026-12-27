import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Review 2, P2-1: a staff tab opened on a published listing must not republish it after
 * another reviewer hid it. Each editor sends the revision it loaded; the save is refused
 * (the route returns 409) when the row has changed since.
 */
describe.runIf(Boolean(process.env.DATABASE_URL))('stale editor saves (database)', () => {
	type Schema = typeof import('../src/lib/server/db/schema');
	let schema: Schema;
	let database: (typeof import('../src/lib/server/db'))['db'];
	let inArray: (typeof import('drizzle-orm'))['inArray'];
	let eq: (typeof import('drizzle-orm'))['eq'];
	const tag = `stale-edit-${Date.now()}`;
	const created: Array<{ table: string; id: string }> = [];

	beforeAll(async () => {
		schema = await import('../src/lib/server/db/schema');
		({ db: database } = await import('../src/lib/server/db'));
		({ inArray, eq } = await import('drizzle-orm'));
	});

	afterAll(async () => {
		for (const name of ['events', 'funding', 'jobs', 'redPagesBusinesses', 'toolboxResources']) {
			const table = (schema as unknown as Record<string, typeof schema.events>)[name];
			const ids = created.filter((row) => row.table === name).map((row) => row.id);
			if (ids.length) await database.delete(table).where(inArray(table.id, ids));
		}
	});

	type Editor = {
		name: string;
		table: string;
		values: (slug: string) => Record<string, unknown>;
		update: (
			id: string,
			data: Record<string, unknown>,
			expected: { status: string; updatedAt: Date | null }
		) => Promise<unknown>;
	};

	const editors: Editor[] = [
		{
			name: 'event',
			table: 'events',
			values: (slug) => ({
				slug,
				title: 'Stale event',
				startDate: new Date('2030-01-01T18:00:00Z')
			}),
			update: async (id, data, expected) =>
				(await import('../src/lib/server/events')).updateEvent(id, data, undefined, expected)
		},
		{
			name: 'funding',
			table: 'funding',
			values: (slug) => ({ slug, title: 'Stale grant' }),
			update: async (id, data, expected) =>
				(await import('../src/lib/server/funding')).updateFunding(id, data, undefined, expected)
		},
		{
			name: 'job',
			table: 'jobs',
			values: (slug) => ({ slug, title: 'Stale job' }),
			update: async (id, data, expected) =>
				(await import('../src/lib/server/jobs')).updateJob(id, data, undefined, expected)
		},
		{
			name: 'Red Pages business',
			table: 'redPagesBusinesses',
			values: (slug) => ({ slug, name: 'Stale business' }),
			update: async (id, data, expected) =>
				(await import('../src/lib/server/red-pages')).updateBusiness(id, data, undefined, expected)
		},
		{
			name: 'Toolbox resource',
			table: 'toolboxResources',
			values: (slug) => ({ slug, title: 'Stale resource', resourceType: 'guide' }),
			update: async (id, data, expected) =>
				(await import('../src/lib/server/toolbox')).updateResource(id, data, undefined, expected)
		}
	];

	it.each(editors)('a stale $name tab cannot republish what another tab hid', async (editor) => {
		const table = (schema as unknown as Record<string, typeof schema.events>)[editor.table];
		const [row] = await database
			.insert(table)
			.values({ ...editor.values(`${tag}-${editor.table}`), status: 'published' } as never)
			.returning();
		created.push({ table: editor.table, id: row!.id });
		const loadedAt = row!.updatedAt;

		// The first tab saves its loaded revision: the database keeps microseconds, the form
		// only milliseconds, and the save must still match.
		expect(
			await editor.update(
				row!.id,
				{ adminNotes: 'first tab' },
				{ status: 'published', updatedAt: loadedAt }
			)
		).toBeTruthy();
		const [afterFirst] = await database.select().from(table).where(eq(table.id, row!.id));

		// A second tab moves it to draft.
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(
			await editor.update(
				row!.id,
				{ status: 'draft' },
				{ status: 'published', updatedAt: afterFirst!.updatedAt }
			)
		).toBeTruthy();

		// The first tab, still showing "published", saves a small edit.
		const stale = await editor.update(
			row!.id,
			{ status: 'published' },
			{ status: 'draft', updatedAt: afterFirst!.updatedAt }
		);
		expect(stale).toBeNull();
		const [now] = await database.select().from(table).where(eq(table.id, row!.id));
		expect(now!.status).toBe('draft');

		// A form opened before editors sent their revision has no field: refused, not let through.
		const { loadedRevision } = await import('../src/lib/server/edit-revision');
		const unproven = await editor.update(
			row!.id,
			{ status: 'published' },
			{ status: 'draft', updatedAt: loadedRevision(new FormData()) }
		);
		expect(unproven).toBeNull();
		const [after] = await database.select().from(table).where(eq(table.id, row!.id));
		expect(after!.status).toBe('draft');
	});
});
