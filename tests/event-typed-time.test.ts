import { afterEach, describe, expect, it } from 'vitest';
import { dateToSiteTimeInput, siteTimeToDate } from '$lib/utils/deadline';
import { formatDisplayDateTime } from '$lib/utils/display';

const zone = process.env.TZ;
afterEach(() => {
	process.env.TZ = zone;
});

const instant = (typed: string) => siteTimeToDate(typed).toISOString();

// The Workers server runs in UTC; a local server or a test machine may not.
describe.each(['UTC', 'America/New_York', 'America/Los_Angeles', 'Pacific/Auckland'])(
	'a time typed into an event form, on a server in %s',
	(server) => {
		it('means Pacific time in winter and in summer', () => {
			process.env.TZ = server;
			expect(instant('2026-12-20T10:00')).toBe('2026-12-20T18:00:00.000Z');
			expect(instant('2026-06-08T10:00')).toBe('2026-06-08T17:00:00.000Z');
			// 7 PM Pacific is already the next day in UTC.
			expect(instant('2026-12-19T19:00')).toBe('2026-12-20T03:00:00.000Z');
		});

		it('follows the clock changes', () => {
			process.env.TZ = server;
			// Spring forward, 8 March 2026: 2 AM does not exist.
			expect(instant('2026-03-08T01:30')).toBe('2026-03-08T09:30:00.000Z');
			expect(instant('2026-03-08T03:30')).toBe('2026-03-08T10:30:00.000Z');
			expect(instant('2026-03-08T02:30')).toBe('2026-03-08T10:30:00.000Z');
			// Fall back, 1 November 2026: 1:30 AM happens twice; the first one is meant.
			expect(instant('2026-11-01T00:30')).toBe('2026-11-01T07:30:00.000Z');
			expect(instant('2026-11-01T01:30')).toBe('2026-11-01T08:30:00.000Z');
			expect(instant('2026-11-01T02:30')).toBe('2026-11-01T10:30:00.000Z');
		});

		it('keeps a day with no clock at UTC midnight and a zoned value at its instant', () => {
			process.env.TZ = server;
			expect(instant('2026-04-10')).toBe('2026-04-10T00:00:00.000Z');
			expect(instant('2026-06-08T17:00:00.000Z')).toBe('2026-06-08T17:00:00.000Z');
			expect(instant('2026-06-08T10:00:00-07:00')).toBe('2026-06-08T17:00:00.000Z');
			// An import hands over a finished date, which is already an instant.
			expect(siteTimeToDate(new Date('2026-06-08T10:00:00.000Z')).toISOString()).toBe(
				'2026-06-08T10:00:00.000Z'
			);
		});

		it('shows the same time back in the edit form and in staff lists', () => {
			process.env.TZ = server;
			for (const typed of ['2026-12-20T10:00', '2026-06-08T10:00', '2026-03-08T03:30']) {
				expect(dateToSiteTimeInput(siteTimeToDate(typed))).toBe(typed);
			}
			expect(dateToSiteTimeInput(new Date('2026-12-20T08:00:00.000Z'))).toBe('2026-12-20T00:00');
			expect(formatDisplayDateTime(instant('2026-06-08T10:00'))).toBe('Jun 8, 2026, 10:00 AM');
			expect(formatDisplayDateTime(siteTimeToDate('2026-12-20T10:00'))).toBe(
				'Dec 20, 2026, 10:00 AM'
			);
			// A day with no clock stays a date.
			expect(formatDisplayDateTime('2026-04-10T00:00:00.000Z')).toBe('Apr 10, 2026');
		});
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'an event saved from the staff form stores Pacific time and reads it back',
	async () => {
		const { db } = await import('$lib/server/db');
		const schema = await import('$lib/server/db/schema');
		const { createEvent, getEventById } = await import('$lib/server/events');
		const { eq } = await import('drizzle-orm');
		const ids: string[] = [];
		try {
			const timed = await createEvent({
				title: `Typed time ${crypto.randomUUID()}`,
				startDate: '2026-06-08T10:00',
				endDate: '2026-06-08T12:30',
				doorsOpenAt: '2026-06-08T09:30'
			});
			ids.push(timed.id);
			const day = await createEvent({
				title: `Day only ${crypto.randomUUID()}`,
				startDate: '2026-04-10',
				endDate: '2026-04-11'
			});
			ids.push(day.id);

			const [row] = await db.select().from(schema.events).where(eq(schema.events.id, timed.id));
			expect(row.startDate?.toISOString()).toBe('2026-06-08T17:00:00.000Z');
			expect(row.endDate?.toISOString()).toBe('2026-06-08T19:30:00.000Z');
			expect(row.doorsOpenAt?.toISOString()).toBe('2026-06-08T16:30:00.000Z');

			const editTimed = await getEventById(timed.id);
			expect(editTimed).toMatchObject({
				startDateInput: '2026-06-08T10:00',
				endDateInput: '2026-06-08T12:30',
				doorsOpenAtInput: '2026-06-08T09:30'
			});
			const editDay = await getEventById(day.id);
			expect(editDay).toMatchObject({
				startDate: '2026-04-10T00:00:00.000Z',
				startDateInput: '2026-04-10T00:00',
				endDateInput: '2026-04-11T00:00'
			});
		} finally {
			for (const id of ids) await db.delete(schema.events).where(eq(schema.events.id, id));
		}
	}
);
