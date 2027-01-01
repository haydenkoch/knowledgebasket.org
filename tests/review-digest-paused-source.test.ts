import { inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

// Pausing a source keeps it enabled and stops its checks, so its health never
// clears. The weekly digest listed it under "sources that need attention" every
// week, and with nothing else to report it alone caused the email to be sent.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'the review digest leaves out a failing source that staff paused',
	async () => {
		const { db } = await import('$lib/server/db');
		const { sources } = await import('$lib/server/db/schema');
		const { buildReviewDigest } = await import('$lib/server/review-digest');
		const [active, paused] = [crypto.randomUUID(), crypto.randomUUID()];
		const broken = (id: string, status: 'active' | 'paused') => ({
			id,
			name: id,
			slug: id,
			coils: ['events'] as ['events'],
			sourceUrl: 'https://example.test/' + id,
			enabled: true,
			status,
			healthStatus: 'broken' as const,
			consecutiveFailureCount: 12
		});
		await db.insert(sources).values([broken(active, 'active'), broken(paused, 'paused')]);
		try {
			const listed = (await buildReviewDigest(new Date())).sources.map((source) => source.id);
			expect(listed).toContain(active);
			expect(listed).not.toContain(paused);
		} finally {
			await db.delete(sources).where(inArray(sources.id, [active, paused]));
		}
	}
);
