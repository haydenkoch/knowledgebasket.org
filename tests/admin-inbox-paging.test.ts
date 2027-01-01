import { eq, inArray, like } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { getAdminQueueSnapshot } from '../src/lib/server/admin-review';

type Inbox = Pick<Awaited<ReturnType<typeof getAdminQueueSnapshot>>, 'sections' | 'total'> & {
	counts: { tab: string; count: number }[];
	everything: number;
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
							await db.$count(
								{ events, jobs, source_candidates: importedCandidates }[kind],
								kind === 'source_candidates'
									? inArray(importedCandidates.status, ['pending_review', 'needs_info'])
									: eq({ events, jobs }[kind].status, 'pending')
							)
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

it.runIf(Boolean(process.env.DATABASE_URL))(
	'the filter of a type holds its submissions and then its imports',
	async () => {
		const { db } = await import('../src/lib/server/db');
		const { importBatches, importedCandidates, jobs, redPagesBusinesses, sources } =
			await import('../src/lib/server/db/schema');
		const { getWaitingCount } = await import('../src/lib/server/admin-review');
		const { load } = await import('../src/routes/admin/+page.server');
		const open = async (query = '') =>
			(await load({
				url: new URL(`http://localhost/admin${query}`),
				locals: { user: { id: crypto.randomUUID(), role: 'admin' } }
			} as never)) as Inbox;
		const numbers = async () => {
			const { counts, everything, total } = await open();
			expect(total).toBe(everything);
			expect(await getWaitingCount(true)).toBe(everything);
			return { everything, ...Object.fromEntries(counts.map(({ tab, count }) => [tab, count])) };
		};
		const id = crypto.randomUUID();
		const slugs = (count: number) =>
			Array.from({ length: count }, (_, index) => ({
				slug: `${id}-${index}`,
				title: 'Waiting',
				status: 'pending' as const
			}));
		const imports = (
			coil: 'jobs' | 'red_pages',
			count: number,
			status: 'pending_review' | 'needs_info' | 'rejected' = 'pending_review'
		) =>
			Array.from({ length: count }, (_, index) => ({
				sourceId: id,
				batchId: id,
				coil,
				status,
				rawData: {},
				normalizedData: { title: `Import ${index}` }
			}));
		try {
			const before = (await numbers()) as Record<string, number>;
			await db.insert(jobs).values(slugs(20));
			await db
				.insert(redPagesBusinesses)
				.values(slugs(2).map(({ title, ...rest }) => ({ ...rest, name: title })));
			await db.insert(sources).values({
				id,
				name: 'Types',
				slug: id,
				coils: ['jobs', 'red_pages'],
				sourceUrl: `https://example.test/${id}`
			});
			await db.insert(importBatches).values({ id, sourceId: id });
			await db
				.insert(importedCandidates)
				.values([
					...imports('jobs', 30),
					...imports('jobs', 4, 'needs_info'),
					...imports('jobs', 5, 'rejected'),
					...imports('red_pages', 3)
				]);

			// Every import is in two filters, but only once in everything.
			expect(await numbers()).toEqual({
				...before,
				everything: before.everything + 20 + 2 + 34 + 3,
				jobs: before.jobs + 20 + 34,
				redpages: before.redpages + 2 + 3,
				sources: before.sources + 34 + 3
			});

			for (const [tab, coil] of [
				['jobs', 'jobs'],
				['redpages', 'red_pages']
			] as const) {
				const first = await open(`?tab=${tab}`);
				expect(first.total).toBe(first.counts.find((entry) => entry.tab === tab)!.count);
				const table = tab === 'jobs' ? jobs : redPagesBusinesses;
				const submitted = await db.$count(table, eq(table.status, 'pending'));
				const seen: string[] = [];
				let crossed = false;
				for (let page = 1; page <= Math.ceil(first.total / first.pageSize); page++) {
					const { sections } = await open(`?tab=${tab}&page=${page}`);
					crossed ||= sections.length === 2;
					for (const { key, items, offset, count, href } of sections) {
						const own = key === tab;
						expect(offset).toBe(Math.max(0, seen.length - (own ? 0 : submitted)));
						expect(count).toBe(own ? submitted : first.total - submitted);
						expect(href).toBe(own ? undefined : `/admin/sources/review?coil=${coil}`);
						for (const item of items) {
							expect(item.coil).toBe(tab);
							expect(item.kind).toBe(seen.length < submitted ? tab : 'source_candidates');
							seen.push(item.id);
						}
					}
				}
				expect(crossed).toBe(true);
				expect(seen).toHaveLength(first.total);
				expect(new Set(seen).size).toBe(first.total);
			}
		} finally {
			await db.delete(importedCandidates).where(eq(importedCandidates.sourceId, id));
			await db.delete(sources).where(eq(sources.id, id));
			await db.delete(jobs).where(like(jobs.slug, `${id}%`));
			await db.delete(redPagesBusinesses).where(like(redPagesBusinesses.slug, `${id}%`));
		}
	}
);
