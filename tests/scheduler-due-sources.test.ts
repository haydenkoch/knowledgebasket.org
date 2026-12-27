import { inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

// The scheduler picked a source when its next check time had passed, or when it
// had never been checked. A daily source whose next check time was cleared was
// therefore never checked again.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'a scheduled source with no next check time is due; a checked manual source is not',
	async () => {
		const { db } = await import('$lib/server/db');
		const { sources } = await import('$lib/server/db/schema');
		const { selectDueSources } = await import('$lib/server/ingestion/scheduler');
		const [daily, manual, waiting] = [1, 2, 3].map(() => crypto.randomUUID());
		const base = (id: string) => ({
			id,
			name: id,
			slug: id,
			coils: ['events'] as ['events'],
			sourceUrl: 'https://example.test/' + id,
			adapterType: 'rss_generic',
			ingestionMethod: 'rss_import' as const,
			status: 'active' as const,
			enabled: true
		});
		await db.insert(sources).values([
			{
				...base(daily),
				fetchCadence: 'daily',
				lastCheckedAt: new Date('2026-01-01T00:00:00Z'),
				nextCheckAt: null
			},
			{
				...base(manual),
				fetchCadence: 'manual',
				lastCheckedAt: new Date('2026-01-01T00:00:00Z'),
				nextCheckAt: null
			},
			{
				...base(waiting),
				fetchCadence: 'daily',
				lastCheckedAt: new Date(),
				nextCheckAt: new Date(Date.now() + 60 * 60 * 1000)
			}
		]);
		try {
			const due = (await selectDueSources(new Date(), 10_000)).map((source) => source.id);
			expect(due).toContain(daily);
			expect(due).not.toContain(manual);
			expect(due).not.toContain(waiting);
		} finally {
			await db.delete(sources).where(inArray(sources.id, [daily, manual, waiting]));
		}
	}
);
