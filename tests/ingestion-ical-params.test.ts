import { expect, it } from 'vitest';
import { parseIcalEvents } from '../src/lib/server/ingestion/adapters/ical-shared';

const calendar = (...event: string[]) =>
	['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', ...event, 'END:VEVENT', 'END:VCALENDAR'].join(
		'\r\n'
	);

// Outlook and Office 365 feeds write LANGUAGE parameters; one such event used
// to make the whole feed fail to parse.
it('parses events whose text properties carry parameters', () => {
	const [event] = parseIcalEvents(
		calendar(
			'UID:o365-1',
			'DTSTART:20270105T150000Z',
			'SUMMARY;LANGUAGE=en-US:Elders Lunch',
			'LOCATION;LANGUAGE=en-US:Tribal Hall',
			'DESCRIPTION;LANGUAGE=en-US:Bring a dish'
		)
	);
	expect(event).toMatchObject({
		summary: 'Elders Lunch',
		location: 'Tribal Hall',
		description: 'Bring a dish'
	});
});
