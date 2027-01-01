import { expect, it } from 'vitest';
import { inArray } from 'drizzle-orm';

// The health address reports these counts.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'a source staff switched off or retired is not counted as an import problem',
	async () => {
		const { db } = await import('$lib/server/db');
		const { sources } = await import('$lib/server/db/schema');
		const { getSourceHealthSummary } = await import('$lib/server/sources');
		const broken = async () => (await getSourceHealthSummary()).healthCounts.broken ?? 0;
		const before = await broken();
		const rows = [
			{ enabled: true, status: 'active' as const },
			{ enabled: false, status: 'active' as const },
			{ enabled: true, status: 'deprecated' as const }
		].map((row) => {
			const id = crypto.randomUUID();
			return {
				...row,
				id,
				name: `kbhunt ${id}`,
				slug: id,
				coils: ['events' as const],
				sourceUrl: `https://example.test/${id}`,
				healthStatus: 'broken' as const
			};
		});
		const ids = rows.map((row) => row.id);
		try {
			await db.insert(sources).values(rows);
			expect((await broken()) - before).toBe(1);
		} finally {
			await db.delete(sources).where(inArray(sources.id, ids));
		}
	}
);
