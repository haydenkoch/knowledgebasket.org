import { expect, it } from 'vitest';
import { icalBody } from '../src/lib/server/ical';

const octets = (line: string) => new TextEncoder().encode(line).length;

it('folds content lines at 75 octets without splitting a character (RFC 5545 3.1)', () => {
	const description = 'DESCRIPTION:' + 'Découverte é '.repeat(30).trim();
	const body = icalBody(['BEGIN:VCALENDAR', description, 'END:VCALENDAR']);
	const physical = body.split('\r\n');
	for (const line of physical) expect(octets(line)).toBeLessThanOrEqual(75);
	// Every continuation line starts with one space, and unfolding restores the text.
	expect(body.replace(/\r\n /g, '')).toContain(description);
	expect(new TextDecoder('utf-8', { fatal: true }).decode(new TextEncoder().encode(body))).toBe(
		body
	);
});

it('ends the calendar with a line break', () => {
	expect(icalBody(['BEGIN:VCALENDAR', 'END:VCALENDAR'])).toBe(
		'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'
	);
});
