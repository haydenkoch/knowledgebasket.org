import { once } from 'node:events';
import { createServer } from 'node:http';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'keeps a rejected import out of review until that source changes it',
	async () => {
		const { db } = await import('$lib/server/db');
		const { sources, importedCandidates } = await import('$lib/server/db/schema');
		const { ingestSource } = await import('$lib/server/ingestion/pipeline');
		const id = crypto.randomUUID();
		let hour = '17';
		const server = createServer((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'text/calendar' });
			res.end(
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
				].join('\r\n')
			);
		});
		server.listen(0, '127.0.0.1');
		try {
			await once(server, 'listening');
			const address = server.address();
			if (!address || typeof address === 'string') throw new Error('No local calendar');
			await db.insert(sources).values({
				id,
				slug: id,
				name: id,
				sourceUrl: 'http://127.0.0.1:' + address.port + '/feed.ics',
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
			server.close();
			await db.delete(sources).where(eq(sources.id, id));
		}
	}
);
