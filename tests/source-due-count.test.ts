import { expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

// The health check and the source pages report how many sources are due; the
// scheduler decides which ones run. Both must go by the same rule.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'the count of due sources includes every source the scheduler would run',
	async () => {
		const { db } = await import('$lib/server/db');
		const { sources } = await import('$lib/server/db/schema');
		const { countDueSources } = await import('$lib/server/ingestion/status-queries');
		const { selectDueSources } = await import('$lib/server/ingestion/scheduler');
		const id = crypto.randomUUID();
		const now = new Date('2027-01-05T10:00:00Z');
		const before = await countDueSources(now);
		try {
			// Checked before, on a daily cadence, with its next check time cleared.
			await db.insert(sources).values({
				id,
				name: `kbhunt ${id}`,
				slug: id,
				coils: ['events' as const],
				sourceUrl: `https://example.test/${id}`,
				enabled: true,
				status: 'active',
				adapterType: 'rss-generic',
				ingestionMethod: 'rss_import',
				fetchCadence: 'daily',
				lastCheckedAt: new Date('2027-01-01T10:00:00Z'),
				nextCheckAt: null
			});
			const picked = await selectDueSources(now, 1000);
			expect(picked.some((source) => source.id === id)).toBe(true);
			expect((await countDueSources(now)) - before).toBe(1);
		} finally {
			await db.delete(sources).where(eq(sources.id, id));
		}
	}
);
