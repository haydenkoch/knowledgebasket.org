import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { icalGenericAdapter } from '../src/lib/server/ingestion/adapters/ical-generic';

// Workers run in UTC; a Pacific dev machine hides date-only mistakes.
beforeAll(() => void vi.stubEnv('TZ', 'UTC'));
afterAll(() => void vi.unstubAllEnvs());

const calendar = (...event: string[]) =>
	['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', ...event, 'END:VEVENT', 'END:VCALENDAR'].join(
		'\r\n'
	);

async function normalize(ics: string) {
	const parsed = await icalGenericAdapter.parse(ics, {});
	expect(parsed.errors).toEqual([]);
	const { records } = await icalGenericAdapter.normalize(parsed.items, 'events', {});
	return records[0];
}

it('keeps an all-day iCal event on its calendar day', async () => {
	const record = await normalize(
		calendar(
			'UID:allday-1',
			'DTSTART;VALUE=DATE:20270115',
			'DTEND;VALUE=DATE:20270116',
			'SUMMARY:Gathering'
		)
	);
	expect(record).toMatchObject({
		is_all_day: true,
		start_date: '2027-01-15T00:00:00.000Z',
		// DTEND is exclusive in iCalendar; stored all-day dates are inclusive.
		end_date: '2027-01-15T00:00:00.000Z'
	});
});

it('turns the exclusive end of a multi-day iCal event into its last day', async () => {
	const record = await normalize(
		calendar(
			'UID:allday-2',
			'DTSTART;VALUE=DATE:20270115',
			'DTEND;VALUE=DATE:20270118',
			'SUMMARY:Big Time'
		)
	);
	expect(record).toMatchObject({
		is_all_day: true,
		start_date: '2027-01-15T00:00:00.000Z',
		end_date: '2027-01-17T00:00:00.000Z'
	});
});

it('leaves a timed iCal event as an instant', async () => {
	const record = await normalize(
		calendar('UID:timed-1', 'DTSTART:20270115T180000Z', 'DTEND:20270115T200000Z', 'SUMMARY:Talk')
	);
	expect(record).toMatchObject({
		is_all_day: false,
		start_date: '2027-01-15T18:00:00.000Z',
		end_date: '2027-01-15T20:00:00.000Z'
	});
});

it.each([
	['-', null, null, false],
	['- ', null, null, false],
	[
		'- 1000 Example Drive, Loleta, CA 95551',
		'1000 Example Drive, Loleta, CA 95551',
		'Loleta',
		false
	],
	['- Zoom', 'Zoom', null, true],
	['Example Hall - Room 5', 'Example Hall - Room 5', null, false],
	['-Annex', '-Annex', null, false]
])('reads the iCal place %j', async (written, place, city, online) => {
	const record = await normalize(
		calendar('UID:place-1', 'DTSTART:20270115T180000Z', 'SUMMARY:Talk', `LOCATION:${written}`)
	);
	expect(record).toMatchObject({
		location_name: place,
		location_address: place,
		location_city: city,
		location_state: city && 'CA',
		location_zip: city && '95551',
		is_virtual: online
	});
});

it('reads a dash-only place as none, so the description can say it is online', async () => {
	const record = await normalize(
		calendar(
			'UID:place-2',
			'DTSTART:20270115T180000Z',
			'SUMMARY:Talk',
			'LOCATION:-',
			'DESCRIPTION:Join via Zoom'
		)
	);
	expect(record).toMatchObject({ location_name: null, is_virtual: true });
});

it('a page that is not a calendar is a failed read, not a check with nothing new', async () => {
	const page = await icalGenericAdapter.parse('<!doctype html><title>Events</title>', {});
	expect(page.success).toBe(false);
	expect(page.errors).toHaveLength(1);
	const empty = await icalGenericAdapter.parse('BEGIN:VCALENDAR\r\nEND:VCALENDAR', {});
	expect([empty.success, empty.items]).toEqual([true, []]);
});
