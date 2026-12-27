import { describe, expect, it } from 'vitest';
import { inArray } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { events } from '$lib/server/db/schema';
import { getEvents } from '$lib/server/events';
import { runUnifiedSearch } from '$lib/server/search-service';
import { SITE_TIME_ZONE, zonedParts, zonedTime } from '$lib/utils/deadline';

describe.runIf(Boolean(process.env.DATABASE_URL))(
	'an event stays public through its last day',
	() => {
		it('keeps today on every surface and drops yesterday, for dated and timed events', async () => {
			const key = crypto.randomUUID();
			const today = zonedParts(new Date(), SITE_TIME_ZONE);
			// A day submitted through the public form: UTC midnight, no all-day flag.
			const dated = (offset: number) =>
				new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
			const pacific = (offset: number, hour: number) =>
				new Date(
					zonedTime(today.year, today.month, today.day + offset, hour, SITE_TIME_ZONE).getTime() +
						60_000
				);
			const rows = [
				{ slug: 'dated-today', startDate: dated(0) },
				{ slug: 'dated-yesterday', startDate: dated(-1) },
				// Already over, but still today in Pacific time.
				{
					slug: 'timed-today',
					startDate: pacific(0, 0),
					endDate: new Date(pacific(0, 0).getTime() + 1)
				},
				{ slug: 'timed-yesterday', startDate: pacific(-1, 22), endDate: pacific(-1, 23) }
			];
			const inserted = await db
				.insert(events)
				.values(
					rows.map((row) => ({
						...row,
						slug: `${key}-${row.slug}`,
						title: `${key} ${row.slug}`,
						status: 'published'
					}))
				)
				.returning({ id: events.id });
			const ids = inserted.map(({ id }) => id);
			const kept = [`${key}-dated-today`, `${key}-timed-today`];
			try {
				const listed = await getEvents({ futureOnly: true, ids });
				expect(listed.map((event) => event.slug).sort()).toEqual(kept);
				// The day has no clock, so the page gets a date, not 4 PM the day before.
				expect(listed.find((event) => event.slug === kept[0])?.startDate).toBe(
					dated(0).toISOString().slice(0, 10)
				);
				expect(listed.find((event) => event.slug === kept[1])?.startDate).toContain('T');

				const found = await runUnifiedSearch({
					surface: 'browse',
					scope: 'events',
					q: key,
					page: 1,
					limit: 10,
					sort: 'relevance',
					filters: {}
				});
				expect(found.results.map((result) => result.slug).sort()).toEqual(kept);
			} finally {
				await db.delete(events).where(inArray(events.id, ids));
			}
		});
	}
);
