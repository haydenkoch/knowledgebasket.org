import { afterEach, expect, it, vi } from 'vitest';

vi.mock('node:dns/promises', () => {
	const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
	return { lookup, default: { lookup } };
});

afterEach(() => void vi.unstubAllGlobals());

async function enrichedEvent(day: string) {
	const { enrichNormalizedRecords } = await import('../src/lib/server/ingestion/detail-enrichment');
	vi.stubGlobal(
		'fetch',
		vi.fn(
			async () =>
				new Response(
					`<html><body><div class="tribe-events-content">Date: ${day} Location: Hall</div></body></html>`,
					{ headers: { 'content-type': 'text/html' } }
				)
		)
	);
	const url = 'https://example.com/events/gathering-' + day;
	const result = await enrichNormalizedRecords(
		{ detailEnrichment: { enabled: true } } as never,
		[{ fields: {}, sourceItemId: '1', sourceItemUrl: url }] as never,
		[{ coil: 'events', title: 'Gathering', url, start_date: '' }] as never
	);
	return result.records[0] as { start_date: string; is_all_day?: boolean };
}

// A page that gives only a day is an all-day event on that day, winter or
// summer. A fixed "07:00 UTC" was 11 PM the evening before from November to March.
it.each(['2027-01-15', '2027-07-15'])('reads a detail-page date %s as that day', async (day) => {
	expect(await enrichedEvent(day)).toMatchObject({
		start_date: `${day}T00:00:00.000Z`,
		is_all_day: true
	});
});

it.runIf(Boolean(process.env.DATABASE_URL))(
	'an event dated from its detail page is still upcoming on its day',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		const { getEvents } = await import('$lib/server/events');
		const { eq } = await import('drizzle-orm');
		const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Los_Angeles' });
		const record = await enrichedEvent(today);
		const [row] = await db
			.insert(events)
			.values({
				title: 'Detail date ' + crypto.randomUUID(),
				slug: crypto.randomUUID(),
				status: 'published',
				startDate: new Date(record.start_date),
				isAllDay: record.is_all_day === true
			})
			.returning({ id: events.id });
		try {
			const [item] = await getEvents({ ids: [row.id], futureOnly: true });
			expect(item?.startDate).toBe(today);
		} finally {
			await db.delete(events).where(eq(events.id, row.id));
		}
	}
);
