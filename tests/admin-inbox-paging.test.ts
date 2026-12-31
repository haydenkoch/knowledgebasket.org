import { eq, like } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { getAdminQueueSnapshot } from '../src/lib/server/admin-review';

type Inbox = Pick<Awaited<ReturnType<typeof getAdminQueueSnapshot>>, 'sections' | 'total'> & {
	counts: { tab: string; count: number }[];
	pageSize: number;
};

it.runIf(Boolean(process.env.DATABASE_URL))(
	'every waiting item is on exactly one page of the inbox',
	async () => {
		const { db } = await import('../src/lib/server/db');
		const { events, importBatches, importedCandidates, jobs, sources } =
			await import('../src/lib/server/db/schema');
		const { getWaitingCount } = await import('../src/lib/server/admin-review');
		const { load } = await import('../src/routes/admin/+page.server');
		const open = async (query: string, role = 'admin') =>
			(await load({
				url: new URL(`http://localhost/admin${query}`),
				locals: { user: { id: crypto.randomUUID(), role } }
			} as never)) as Inbox;
		const id = crypto.randomUUID();
		// Saved together, so only the tiebreaker keeps their order.
		const at = new Date('2026-01-01T00:00:00Z');
		const many = <T>(count: number, make: (index: number) => T) =>
			Array.from({ length: count }, (_, index) => make(index));
		const waiting = (index: number) => ({
			slug: `${id}-${index}`,
			title: 'Waiting',
			status: 'pending' as const,
			updatedAt: at
		});
		try {
			await db.insert(events).values(many(30, waiting));
			await db.insert(jobs).values(many(7, waiting));
			await db.insert(sources).values({
				id,
				name: 'Paging',
				slug: id,
				coils: ['events'],
				sourceUrl: `https://example.test/${id}`
			});
			await db.insert(importBatches).values({ id, sourceId: id });
			await db.insert(importedCandidates).values(
				many(60, (index) => ({
					sourceId: id,
					batchId: id,
					coil: 'events' as const,
					rawData: {},
					normalizedData: { title: `Import ${index}` },
					importedAt: at
				}))
			);

			for (const role of ['admin', 'moderator'])
				for (const [query, kinds] of [
					['?tab=all', ['events', 'jobs', 'source_candidates']],
					['?tab=submissions', ['events', 'jobs']],
					['?tab=sources', ['source_candidates']]
				] as const) {
					const first = await open(query, role);
					if (query === '?tab=all')
						expect(first.total).toBe(await getWaitingCount(role === 'admin'));
					const seen: string[] = [];
					const pages = Math.ceil(first.total / first.pageSize);
					for (let page = 1; page <= pages; page++) {
						const { sections } = await open(`${query}&page=${page}`, role);
						const ids = sections.flatMap(({ items }) => items.map((item) => item.id));
						expect(ids).toHaveLength(Math.min(25, first.total - seen.length));
						// The place of the first item among its own kind.
						for (const { key, offset } of sections.slice(0, 1))
							expect(offset).toBe(seen.filter((entry) => entry.startsWith(key)).length);
						seen.push(...sections.flatMap(({ key, items }) => items.map((item) => key + item.id)));
					}
					expect(new Set(seen).size).toBe(first.total);
					for (const kind of kinds)
						expect(seen.filter((entry) => entry.startsWith(kind))).toHaveLength(
							first.counts.find(
								({ tab }) => tab === (kind === 'source_candidates' ? 'sources' : kind)
							)!.count
						);
					// A page past the end opens the last one.
					await expect(open(`${query}&page=${pages + 5}`, role)).rejects.toMatchObject({
						status: 302,
						location: `/admin${query}&page=${pages}`
					});
				}
		} finally {
			await db.delete(importedCandidates).where(eq(importedCandidates.sourceId, id));
			await db.delete(sources).where(eq(sources.id, id));
			await db.delete(events).where(like(events.slug, `${id}%`));
			await db.delete(jobs).where(like(jobs.slug, `${id}%`));
		}
	}
);
