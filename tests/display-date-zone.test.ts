import { afterAll, beforeAll, expect, it } from 'vitest';
import { formatDisplayDate, formatDisplayDateTime } from '../src/lib/utils/display';

// The Worker's clock is UTC; the site's day is Pacific.
const hostZone = process.env.TZ;
beforeAll(() => {
	process.env.TZ = 'UTC';
});
afterAll(() => {
	process.env.TZ = hostZone;
});

// A deadline of 11:59 PM Pacific on Jan 15 was printed as Jan 16 by the server,
// a day after the listing had already closed.
it('a timed deadline shows its Pacific day wherever it is rendered', () => {
	expect(formatDisplayDate('2027-01-16T07:59:59.000Z')).toBe('Jan 15, 2027');
	expect(formatDisplayDate(new Date('2027-01-16T07:59:59.000Z'))).toBe('Jan 15, 2027');
	expect(formatDisplayDateTime('2027-01-16T07:59:00.000Z')).toContain('11:59 PM');
});

it('a date with no time keeps its calendar day', () => {
	expect(formatDisplayDate('2027-01-15')).toBe('Jan 15, 2027');
	expect(formatDisplayDate('2027-01-15T00:00:00.000Z')).toBe('Jan 15, 2027');
	expect(formatDisplayDate(new Date('2027-01-15T00:00:00.000Z'))).toBe('Jan 15, 2027');
});
