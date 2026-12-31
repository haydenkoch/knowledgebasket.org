import { afterEach, expect, it, vi } from 'vitest';
import { findDate, parseDateField } from '../src/lib/server/ingestion/shared';

afterEach(() => vi.useRealTimers());

// JavaScript reads the "-7" in a day range as the year 2007.
it('a day range keeps its year and starts on its first day', () => {
	expect(parseDateField('Jan 5-7, 2027')).toBe('2027-01-05');
	expect(parseDateField('January 5 – 7, 2027')).toBe('2027-01-05');
	expect(parseDateField('Jan 5, 2027 7:00 PM - 9:00 PM')).toBe('2027-01-06T03:00:00.000Z');
});

it.each([
	['December 31 – January 2, 2027', '2026-12-31'],
	['Dec. 30 - Jan. 3, 2027', '2026-12-30'],
	['January 30 – February 2, 2027', '2027-01-30'],
	['December 30, 2026 – January 2, 2027', '2026-12-30'],
	['December 31 – Jannuary 2, 2027', null],
	['Decembrr 31 - Jan. 2, 2027', null],
	['February 30 – March 2, 2027', null]
])('reads the first day of a month range %s', (text, expected) => {
	expect(parseDateField(text)).toBe(expected);
});

it.each([
	['Applications close February 30, 2027.', null],
	['Applications close 2/29/2027.', null],
	['Applications close 2027-02-29.', null],
	['Applications close February 29, 2028.', '2028-02-29']
])('validates the day extracted from %s', (text, expected) => {
	expect(findDate(text)).toBe(expected);
});

// JavaScript fills in the year 2001 when the text has none.
it('a date written without a year is the nearest such day, not one in 2001', () => {
	vi.useFakeTimers({ now: new Date('2026-12-20T18:00:00Z') });
	expect(parseDateField('January 5')).toBe('2027-01-05');
	expect(parseDateField('Monday, December 14')).toBe('2026-12-14');
	expect(parseDateField('Mar 14 7:00 PM')).toBe('2027-03-15T02:00:00.000Z');
	// A year that is written is left alone.
	expect(parseDateField('January 5, 2001')).toBe('2001-01-05');
	expect(parseDateField('1/5/01')).toBe('2001-01-05');
});

// Each of these was unreadable, so the event was refused as having no date.
it('common ways of writing a day and time are read', () => {
	expect(parseDateField('January 5th, 2027')).toBe('2027-01-05');
	expect(parseDateField('Tuesday, January 5th 2027')).toBe('2027-01-05');
	const sevenPm = '2027-01-06T03:00:00.000Z';
	expect(parseDateField('January 5, 2027 at 7:00 PM')).toBe(sevenPm);
	expect(parseDateField('January 5, 2027 7pm')).toBe(sevenPm);
	expect(parseDateField('January 5, 2027 7:00pm')).toBe(sevenPm);
	expect(parseDateField('Jan 5, 2027, 7:00 p.m.')).toBe(sevenPm);
	expect(parseDateField('Jan 5, 2027 | 7:00 PM')).toBe(sevenPm);
	expect(parseDateField('January 5, 2027 7:00 PM PT')).toBe(sevenPm);
	// August is not a time of day.
	expect(parseDateField('5 August 2027')).toBe('2027-08-05');
});
