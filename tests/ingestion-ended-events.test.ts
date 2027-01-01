import { afterEach, describe, expect, it, vi } from 'vitest';
import { eventHasEnded, leaveOutReason } from '../src/lib/server/ingestion/pipeline';
import type { NormalizedRecord } from '../src/lib/server/ingestion/types';

const ended = (now: string, event: object, coil = 'events') =>
	eventHasEnded(
		{ coil, end_date: null, timezone: null, ...event } as unknown as NormalizedRecord,
		new Date(now)
	);

it('a day with no time runs to its end in the time zone of the event', () => {
	const day = { start_date: '2026-07-01T00:00:00.000Z', is_all_day: true };
	// Midnight is 07:00 UTC in Pacific summer time and 04:00 UTC in New York.
	expect(ended('2026-07-02T06:59:00Z', day)).toBe(false);
	expect(ended('2026-07-02T07:00:00Z', day)).toBe(true);
	const eastern = { ...day, timezone: 'America/New_York' };
	expect(ended('2026-07-02T03:59:00Z', eastern)).toBe(false);
	expect(ended('2026-07-02T04:00:00Z', eastern)).toBe(true);
	expect(ended('2026-07-02T06:59:00Z', { ...day, timezone: 'Not a zone' })).toBe(false);
	expect(ended('2026-07-02T06:59:00Z', { start_date: '2026-07-01' })).toBe(false);
	expect(ended('2026-07-02T07:00:00Z', { start_date: '2026-07-01' })).toBe(true);
});

it('an event of several days ends on its last day', () => {
	const days = { start_date: '2026-07-01', end_date: '2026-07-04', is_all_day: true };
	expect(ended('2026-07-05T06:59:00Z', days)).toBe(false);
	expect(ended('2026-07-05T07:00:00Z', days)).toBe(true);
});

it('an event with a time ends at its end, or with its day when no end is given', () => {
	const timed = { start_date: '2026-07-01T17:00:00Z', is_all_day: false };
	expect(ended('2026-07-01T18:59:00Z', { ...timed, end_date: '2026-07-01T19:00:00Z' })).toBe(false);
	expect(ended('2026-07-01T19:00:00Z', { ...timed, end_date: '2026-07-01T19:00:00Z' })).toBe(true);
	expect(ended('2026-07-02T06:59:00Z', timed)).toBe(false);
	expect(ended('2026-07-02T07:00:00Z', timed)).toBe(true);
});

it('keeps what is not clearly over, and everything that is not an event', () => {
	const past = { start_date: '2020-01-01' };
	const now = '2026-07-01T00:00:00Z';
	expect(ended(now, past)).toBe(true);
	expect(ended(now, { start_date: '' })).toBe(false);
	expect(ended(now, { start_date: 'soon' })).toBe(false);
	expect(ended(now, { ...past, end_date: 'later' })).toBe(false);
	expect(ended(now, { ...past, is_recurring: true })).toBe(false);
	expect(ended(now, { ...past, deadline: '2020-01-01' }, 'funding')).toBe(false);
	expect(ended(now, { ...past, closing_date: '2020-01-01' }, 'jobs')).toBe(false);
});

describe('new items left out of the queue', () => {
	afterEach(() => void vi.useRealTimers());
	const reason = (item: object, config = {}, now = '2027-03-10T20:00:00Z') => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(now));
		return leaveOutReason({ title: 'Example', ...item } as unknown as NormalizedRecord, {}, config);
	};

	it('a job closes at the end of its closing day in Pacific time', () => {
		const job = { coil: 'jobs', posted_date: null, closing_date: '2027-03-10T00:00:00.000Z' };
		expect(reason(job, {}, '2027-03-11T07:59:00Z')).toBeNull();
		expect(reason(job, {}, '2027-03-11T08:00:00Z')).toBe('closed');
	});

	it.each([
		['2027-01-09T20:00:00.000Z', null, 'closed'],
		['2027-01-09T20:00:01.000Z', null, null],
		['2020-01-01T00:00:00.000Z', '2027-06-01T00:00:00.000Z', null],
		[null, null, null],
		['not a date', null, null]
	])('a job posted %s that closes %s gives %s', (posted_date, closing_date, expected) => {
		expect(reason({ coil: 'jobs', posted_date, closing_date })).toBe(expected);
	});

	it.each([
		['open', '2027-03-01T00:00:00.000Z', 'closed'],
		['open', '2027-04-01T00:00:00.000Z', null],
		['open', null, null],
		['closed', null, 'closed'],
		['closed', '2027-04-01T00:00:00.000Z', 'closed'],
		// A rolling program's deadline is one round's, as in approval.
		['rolling', '2027-03-01T00:00:00.000Z', null],
		['upcoming', null, null]
	])('%s funding due %s gives %s', (status, deadline, expected) => {
		expect(reason({ coil: 'funding', status, deadline })).toBe(expected);
	});

	it.each([
		['Tribal Office CLOSED for the holiday', 'title'],
		['Office  closed', 'title'],
		['(Office closed)', 'title'],
		['Post office closedown', null],
		['Backoffice closed', null],
		['Q&A (part 1): Basket weaving', 'title'],
		['Reunión anual', 'title'],
		['Reunións', null]
	])('the title %j gives %s', (title, expected) => {
		const config = { skipTitles: ['office closed', ' Q&A (part 1)', 'reunión'] };
		for (const coil of ['events', 'jobs', 'funding', 'red_pages', 'toolbox'])
			expect(reason({ coil, title }, config)).toBe(expected);
		expect(reason({ coil: 'toolbox', title })).toBeNull();
	});
});
