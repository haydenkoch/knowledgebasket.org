import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Every hostname resolves to a public address; nothing leaves the process.
const lookup = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => ({ lookup, default: { lookup } }));

import { fetchEventsFromIcalFeed, readIcalEvents } from '../src/lib/server/ical-feed';

const fetchMock = vi.fn();
const hostZone = process.env.TZ;
beforeEach(() => {
	fetchMock.mockReset();
	lookup.mockResolvedValue([{ address: '93.184.215.14', family: 4 }]);
	vi.stubGlobal('fetch', fetchMock);
	// The ingestion Worker runs in UTC.
	process.env.TZ = 'UTC';
});
afterEach(() => {
	vi.unstubAllGlobals();
	if (hostZone === undefined) delete process.env.TZ;
	else process.env.TZ = hostZone;
});

const calendar = (...events: string[]) =>
	[
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		'PRODID:-//kbhunt//EN',
		...events.flatMap((lines, index) => [
			'BEGIN:VEVENT',
			`UID:kbhunt-${index}`,
			`SUMMARY:Event ${index}`,
			...lines.split('\n'),
			'END:VEVENT'
		]),
		'END:VCALENDAR'
	].join('\r\n');

const preview = (body: string, from: Date) => {
	fetchMock.mockResolvedValue(
		new Response(body, { status: 200, headers: { 'content-type': 'text/calendar' } })
	);
	return fetchEventsFromIcalFeed('https://calendar.example.org/feed.ics', { from });
};

it('an evening event keeps its Pacific day and its hours', async () => {
	// 7 PM on 4 January in California is already 5 January in UTC.
	const events = await preview(
		calendar('DTSTART:20270105T030000Z\nDTEND:20270105T050000Z'),
		new Date('2027-01-01T00:00:00Z')
	);
	expect(events.map((event) => [event.startDate, event.endDate])).toEqual([
		['2027-01-04T19:00', '2027-01-04T21:00']
	]);
});

it('an all-day event keeps its own day on a UTC host', async () => {
	const events = await preview(
		calendar('DTSTART;VALUE=DATE:20270105'),
		new Date('2027-01-01T00:00:00Z')
	);
	expect(events.map((event) => event.startDate)).toEqual(['2027-01-05']);
});

// A calendar's all-day DTEND names the day after the last day.
it('an all-day event ends on its last day, not the day after', async () => {
	const events = await preview(
		calendar(
			'DTSTART;VALUE=DATE:20270105\nDTEND;VALUE=DATE:20270106',
			'DTSTART;VALUE=DATE:20270110\nDTEND;VALUE=DATE:20270113'
		),
		new Date('2027-01-01T00:00:00Z')
	);
	expect(events.map((event) => [event.startDate, event.endDate])).toEqual([
		['2027-01-05', undefined],
		['2027-01-10', '2027-01-12']
	]);
});

it("today's all-day event is not dropped once the day has begun", async () => {
	const events = await preview(
		calendar('DTSTART;VALUE=DATE:20270105\nDTEND;VALUE=DATE:20270106'),
		new Date('2027-01-05T18:00:00Z')
	);
	expect(events.map((event) => event.startDate)).toEqual(['2027-01-05']);
});

it('only the publisher of News from Native California gets its name on an event', async () => {
	const body = calendar('DTSTART;VALUE=DATE:20270105');
	const from = new Date('2027-01-01T00:00:00Z');
	const [other] = await preview(body, from);
	expect([other.hostOrg, other.region, other.eventUrl]).toEqual([undefined, undefined, undefined]);
	const [file] = readIcalEvents(body, { from });
	expect([file.title, file.startDate, file.hostOrg]).toEqual(['Event 0', '2027-01-05', undefined]);

	fetchMock.mockResolvedValue(new Response(body, { status: 200 }));
	const [own] = await fetchEventsFromIcalFeed('https://newsfromnativecalifornia.com/feed.ics', {
		from
	});
	expect(own.hostOrg).toBe('News from Native California');
});

it('an address that answers with a web page is an error, not an empty calendar', async () => {
	await expect(
		preview('<!doctype html><title>Events</title>', new Date('2027-01-01T00:00:00Z'))
	).rejects.toThrow(/not a calendar/);
	expect(await preview(calendar(), new Date('2027-01-01T00:00:00Z'))).toEqual([]);
});

it('a feed that cannot be read is an error, not an empty calendar', async () => {
	fetchMock.mockResolvedValue(new Response('nope', { status: 500 }));
	await expect(fetchEventsFromIcalFeed('https://calendar.example.org/feed.ics')).rejects.toThrow(
		/500/
	);
});
