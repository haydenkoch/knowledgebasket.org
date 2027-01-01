import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'lists only upcoming events in the sitemap',
	async () => {
		const { db } = await import('../src/lib/server/db');
		const { events } = await import('../src/lib/server/db/schema');
		const { GET } = await import('../src/routes/sitemap.xml/+server');
		const { inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const day = 86_400_000;
		const rows = await db
			.insert(events)
			.values(
				[
					{ slug: `past-${marker}`, offset: -30 },
					{ slug: `future-${marker}`, offset: 30 }
				].map(({ slug, offset }) => ({
					title: `Sitemap ${slug}`,
					slug,
					status: 'published',
					startDate: new Date(Date.now() + offset * day),
					endDate: new Date(Date.now() + offset * day + 3_600_000)
				}))
			)
			.returning({ id: events.id });
		try {
			const response = await GET({
				url: new URL('https://kb.example.com/sitemap.xml')
			} as Parameters<typeof GET>[0]);
			const xml = await response.text();
			expect(xml).toContain(`/events/future-${marker}</loc>`);
			expect(xml).not.toContain(`/events/past-${marker}</loc>`);
		} finally {
			await db.delete(events).where(
				inArray(
					events.id,
					rows.map(({ id }) => id)
				)
			);
		}
	}
);
