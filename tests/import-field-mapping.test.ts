import { afterEach, expect, it, vi } from 'vitest';
import { icalGenericAdapter } from '../src/lib/server/ingestion/adapters/ical-generic';
import { usaJobsApiAdapter } from '../src/lib/server/ingestion/adapters/usajobs-api';
import type { NormalizedEvent } from '../src/lib/server/ingestion/types';
import { planCandidateMerge } from '../src/lib/server/import-candidate-merge';

afterEach(() => vi.unstubAllGlobals());

async function event(...lines: string[]) {
	const parsed = await icalGenericAdapter.parse(
		[
			'BEGIN:VCALENDAR',
			'VERSION:2.0',
			'BEGIN:VEVENT',
			'UID:1',
			'SUMMARY:Gathering',
			'DTSTART:20270115T180000Z',
			...lines,
			'END:VEVENT',
			'END:VCALENDAR'
		].join('\r\n'),
		{}
	);
	const { records } = await icalGenericAdapter.normalize(parsed.items, 'events', {});
	return records[0] as NormalizedEvent;
}

it.each([
	['Hall\\, 10250 Main St\\, Bishop\\, CA 93514\\, USA', 'Bishop', 'CA', '93514'],
	['Hall\\, 1 Main St\\, Bishop\\, CA\\, 93514\\, United States', 'Bishop', 'CA', '93514'],
	['Sacramento\\, California', 'Sacramento', 'CA', null],
	['12345 Tribal Rd\\, Covelo\\, CA', 'Covelo', 'CA', null],
	['Community Hall\\, Big Room', null, null, null]
])('reads the town from the end of "%s"', async (location, city, state, zip) => {
	expect(await event(`LOCATION:${location}`)).toMatchObject({
		location_city: city,
		location_state: state,
		location_zip: zip
	});
});

it.each([
	[['LOCATION:Tribal Hall', 'DESCRIPTION:Register online. Youth teams welcome.'], false],
	[['LOCATION:Zoom'], true],
	[['LOCATION:https://us02web.zoom.us/j/123'], true],
	[['DESCRIPTION:Register online for the picnic'], false],
	[['DESCRIPTION:Join us via Zoom'], true]
])('%j is online: %s', async (lines, online) => {
	expect((await event(...lines)).is_virtual).toBe(online);
});

it('an iCal source reads the feed address staff set in its options', async () => {
	const fetched = vi.fn(async (_url: string | URL) => new Response('BEGIN:VCALENDAR'));
	vi.stubGlobal('fetch', fetched);
	await icalGenericAdapter.fetch({
		sourceUrl: 'https://example.com/events',
		fetchUrl: null,
		adapterConfig: { fetchUrl: 'https://example.com/feed.ics' }
	} as never);
	expect(String(fetched.mock.calls[0][0])).toBe('https://example.com/feed.ics');
});

it.each([
	[[{ Name: 'Part-time', Code: '2' }], 'part_time'],
	['Part-Time', 'part_time']
])('reads the USAJOBS schedule %j', async (PositionSchedule, jobType) => {
	const parsed = await usaJobsApiAdapter.parse(
		JSON.stringify({
			items: [
				{
					MatchedObjectDescriptor: {
						PositionTitle: 'Ranger',
						PositionURI: 'https://www.usajobs.gov/job/1',
						PositionSchedule
					}
				}
			]
		}),
		{}
	);
	const { records } = await usaJobsApiAdapter.normalize(parsed.items, 'jobs', {});
	expect(records[0]).toMatchObject({ job_type: jobType });
});

it('an event that is no longer online loses the online link its source gave it', () => {
	const online = { is_virtual: true, virtual_url: 'https://example.com/live' };
	const inPerson = { is_virtual: false, virtual_url: null };
	expect(planCandidateMerge('events', inPerson, online, online).patch).toMatchObject({
		virtualEventUrl: null,
		eventFormat: null
	});
	// Staff added this link; the source never said the event was online.
	expect(planCandidateMerge('events', inPerson, online, {}).patch).not.toHaveProperty(
		'virtualEventUrl'
	);
});

it('a new website from the source reaches an unedited business', () => {
	const live = { website: 'https://old.example' };
	const next = { website: 'https://new.example' };
	expect(planCandidateMerge('red_pages', next, live, live).patch).toMatchObject(next);
	expect(
		planCandidateMerge('red_pages', next, { website: 'https://staff.example' }, live).patch
	).not.toHaveProperty('website');
});
