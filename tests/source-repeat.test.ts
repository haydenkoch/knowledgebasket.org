import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

// Source fetches refuse loopback hosts, so the feed is served by a stubbed fetch on a public-looking IP.
const FEED_URL = 'http://93.184.215.14/feed.ics';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'keeps a rejected import out of review until that source changes it',
	async () => {
		const { db } = await import('$lib/server/db');
		const { sources, importedCandidates } = await import('$lib/server/db/schema');
		const { ingestSource } = await import('$lib/server/ingestion/pipeline');
		const id = crypto.randomUUID();
		let hour = '17';
		const feed = () =>
			new Response(
				[
					'BEGIN:VCALENDAR',
					'VERSION:2.0',
					'BEGIN:VEVENT',
					'UID:' + id,
					'DTSTART:20300201T' + hour + '0000Z',
					'DTEND:20300201T200000Z',
					'SUMMARY:Open studio ' + id,
					'LOCATION:Auburn',
					'END:VEVENT',
					'END:VCALENDAR',
					''
				].join('\r\n'),
				{ headers: { 'Content-Type': 'text/calendar' } }
			);
		const realFetch = globalThis.fetch;
		vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) =>
			String(input instanceof Request ? input.url : input) === FEED_URL
				? Promise.resolve(feed())
				: realFetch(input, init)
		);
		try {
			await db.insert(sources).values({
				id,
				slug: id,
				name: id,
				sourceUrl: FEED_URL,
				coils: ['events'],
				enabled: false,
				adapterType: 'ical_generic',
				ingestionMethod: 'ical_import'
			});
			const run = async () => {
				const result = await ingestSource(id);
				expect(result.success).toBe(true);
				return result.candidatesCreated;
			};
			expect(await run()).toBe(1);
			expect(await run()).toBe(0);
			const fromFeed = eq(importedCandidates.sourceId, id);
			await db.update(importedCandidates).set({ status: 'rejected' }).where(fromFeed);
			expect(await run()).toBe(0);
			hour = '18';
			expect(await run()).toBe(1);
			hour = '17';
			expect(await run()).toBe(0);
			const rows = await db
				.select({ status: importedCandidates.status, data: importedCandidates.normalizedData })
				.from(importedCandidates)
				.where(fromFeed);
			expect(rows).toHaveLength(2);
			expect(rows.find((r) => r.status === 'pending_review')?.data).toMatchObject({
				start_date: '2030-02-01T18:00:00.000Z'
			});
		} finally {
			vi.unstubAllGlobals();
			await db.delete(sources).where(eq(sources.id, id));
		}
	}
);
