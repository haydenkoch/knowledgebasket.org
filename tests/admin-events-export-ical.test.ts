import { expect, it, vi } from 'vitest';

const title = 'Gathering of basket weavers, singers and language keepers — ' + 'é'.repeat(60);

vi.mock('$lib/server/events', () => ({
	getEventsForAdmin: vi.fn(async () => ({
		events: [
			{
				id: 'event-1',
				title,
				startDate: '2026-06-08T17:00:00.000Z',
				endDate: '2026-06-08T19:00:00.000Z',
				location: 'Community hall',
				cost: '=HYPERLINK("https://bad.test")',
				eventUrl: 'https://example.test/' + 'a'.repeat(90)
			},
			{ id: 'event-2', title: 'Sum', cost: '+(1-2)' },
			{ id: 'event-3', title: 'Number', cost: '-12.50' }
		]
	}))
}));

it('the staff calendar export folds long lines and ends with a line break', async () => {
	const { GET } = await import('../src/routes/admin/events/export/+server');
	const response = await GET({
		url: new URL('http://localhost/admin/events/export?format=ical'),
		locals: { user: { id: 'staff-1', role: 'admin' } }
	} as never);
	const body = await response.text();

	expect(body.endsWith('END:VCALENDAR\r\n')).toBe(true);
	const lines = body.split('\r\n');
	for (const line of lines) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
	// Unfolding gives the whole value back, with no character split.
	const unfolded = body.replace(/\r\n /g, '');
	expect(unfolded).toContain(
		'SUMMARY:Gathering of basket weavers\\, singers and language keepers — ' + 'é'.repeat(60)
	);
	expect(unfolded).toContain('URL:https://example.test/' + 'a'.repeat(90));
});

it('the spreadsheet export keeps text that looks like a formula as text', async () => {
	const { GET } = await import('../src/routes/admin/events/export/+server');
	const response = await GET({
		url: new URL('http://localhost/admin/events/export?format=csv'),
		locals: { user: { id: 'staff-1', role: 'admin' } }
	} as never);
	const csv = await response.text();
	expect(csv).toContain(`"'=HYPERLINK(""https://bad.test"")"`);
	expect(csv).toContain(`,'+(1-2),`);
	expect(csv).toContain(',-12.50,');
});
