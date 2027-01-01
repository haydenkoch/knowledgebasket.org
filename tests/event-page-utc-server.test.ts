import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { events } from '$lib/server/db/schema';
import { startDevServer } from './helpers/dev-server';

// Production servers run on the UTC clock. An evening event in California is already "tomorrow"
// in UTC, so anything that reads the server's own zone prints the wrong day and hour.
// Sunday 8 June 2031: doors 6:00 PM, starts 7:00 PM, ends 9:30 PM Pacific.
const START = '2031-06-09T02:00:00.000Z';
const END = '2031-06-09T04:30:00.000Z';
const DOORS = '2031-06-09T01:00:00.000Z';

describe.runIf(Boolean(process.env.DATABASE_URL))('event pages rendered by a UTC server', () => {
	const key = `utc-${crypto.randomUUID()}`;
	let server: Awaited<ReturnType<typeof startDevServer>>;
	let id: string;

	beforeAll(async () => {
		const [row] = await db
			.insert(events)
			.values({
				slug: key,
				title: `${key} Evening Gathering`,
				status: 'published',
				description: '<p>An evening of stories and song.</p>',
				location: 'Sacramento, CA',
				region: 'California',
				startDate: new Date(START),
				endDate: new Date(END),
				doorsOpenAt: new Date(DOORS)
			})
			.returning({ id: events.id });
		id = row.id;
		server = await startDevServer(56230, { TZ: 'UTC' });
	});

	afterAll(async () => {
		await server?.stop();
		if (id) await db.delete(events).where(eq(events.id, id));
	});

	const wrongDay = /June 9|Jun 9|Monday/;
	const wrongHour = /\b[12]:00 AM|\b4:30 AM/;

	it('shows the Pacific day and time on the page, in link previews and in structured data', async () => {
		const html = await fetch(`${server.baseUrl}/events/${key}`).then((response) => response.text());
		const $ = cheerio.load(html);

		const structured = $('script[type="application/ld+json"]')
			.toArray()
			.flatMap((node) => {
				const parsed = JSON.parse($(node).text());
				return Array.isArray(parsed) ? parsed : (parsed['@graph'] ?? [parsed]);
			})
			.find((entry) => entry['@type'] === 'Event');
		expect(structured, 'Event structured data').toBeTruthy();
		// The instant must be right, and it must not be written as a bare UTC wall-clock time.
		expect(new Date(structured.startDate).toISOString()).toBe(START);
		expect(new Date(structured.endDate).toISOString()).toBe(END);
		expect(structured.startDate).toMatch(/^2031-06-08T19:00:00(\.000)?-07:00$|Z$/);

		const previews = [
			$('meta[name="description"]').attr('content'),
			$('meta[property="og:description"]').attr('content'),
			$('meta[name="twitter:description"]').attr('content'),
			$('meta[property="og:title"]').attr('content'),
			$('meta[property="og:image"]').attr('content'),
			$('title').text()
		]
			.filter(Boolean)
			.map((value) => decodeURIComponent(String(value)));
		expect(previews.length).toBeGreaterThan(3);
		for (const preview of previews) {
			expect(preview).not.toMatch(wrongDay);
			expect(preview).not.toMatch(wrongHour);
		}

		$('script, style, head').remove();
		const text = $('body').text().replace(/\s+/g, ' ');
		expect(text).toContain('June 8, 2031');
		expect(text).toMatch(/Sunday|Sun\b/);
		expect(text).toContain('7:00 PM');
		expect(text).toContain('9:30 PM');
		expect(text).toContain('6:00 PM');
		expect(text).not.toMatch(wrongDay);
		expect(text).not.toMatch(wrongHour);
	});

	it('shows the Pacific day in search results', async () => {
		for (const path of [`/search?q=${key}`]) {
			const html = await fetch(`${server.baseUrl}${path}`).then((response) => response.text());
			const $ = cheerio.load(html);
			$('script, style, head').remove();
			const text = $('body').text().replace(/\s+/g, ' ');
			expect(text, path).toContain(`${key} Evening Gathering`);
			expect(text, path).toMatch(/Jun(e)? 8/);
			expect(text, path).not.toMatch(wrongDay);
			expect(text, path).not.toMatch(wrongHour);
		}
	});
});
