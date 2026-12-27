import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { htmlSelectorAdapter } from '../src/lib/server/ingestion/adapters/html-selector';
import { rssGenericAdapter } from '../src/lib/server/ingestion/adapters/rss-generic';
import { parseDateLike } from '../src/lib/server/ingestion/shared';

// Workers run in UTC; a Pacific dev machine hides these mistakes.
beforeAll(() => void vi.stubEnv('TZ', 'UTC'));
afterAll(() => void vi.unstubAllEnvs());

async function htmlEvent(time: string, config: Record<string, unknown> = {}) {
	const html = `<article class="event"><h3>Big Time</h3><a href="/e/1">More</a>${time}</article>`;
	const parsed = await htmlSelectorAdapter.parse(html, {
		baseUrl: 'https://example.org',
		...config
	});
	const { records } = await htmlSelectorAdapter.normalize(parsed.items, 'events', config);
	return records[0] as { start_date: string; is_all_day?: boolean };
}

it('keeps a date-only HTML event on its day as an all-day event', async () => {
	expect(await htmlEvent('<time datetime="2027-03-05">March 5, 2027</time>')).toMatchObject({
		start_date: '2027-03-05T00:00:00.000Z',
		is_all_day: true
	});
	expect(await htmlEvent('<time>March 5, 2027</time>')).toMatchObject({
		start_date: '2027-03-05T00:00:00.000Z',
		is_all_day: true
	});
});

it('reads an event time with no zone as Pacific time', async () => {
	// 6 PM PST on 5 March is 02:00 UTC on 6 March.
	expect(await htmlEvent('<time datetime="2027-03-05T18:00">6 PM</time>')).toMatchObject({
		start_date: '2027-03-06T02:00:00.000Z',
		is_all_day: false
	});
	expect(await htmlEvent('<time>March 5, 2027 6:30 PM</time>')).toMatchObject({
		start_date: '2027-03-06T02:30:00.000Z',
		is_all_day: false
	});
	// PDT in July.
	expect(await htmlEvent('<time>July 9, 2027 6:00 PM</time>')).toMatchObject({
		start_date: '2027-07-10T01:00:00.000Z'
	});
});

it('keeps the day and time through a parse_date field rule', async () => {
	const config = {
		itemSelector: 'article',
		fieldRules: {
			title: { selector: 'h3' },
			url: { selector: 'a', extract: 'href' },
			date: { selector: 'time', transform: 'parse_date' }
		}
	};
	expect(await htmlEvent('<time>March 5, 2027</time>', config)).toMatchObject({
		start_date: '2027-03-05T00:00:00.000Z',
		is_all_day: true
	});
	expect(await htmlEvent('<time>March 5, 2027 6:00 PM</time>', config)).toMatchObject({
		start_date: '2027-03-06T02:00:00.000Z',
		is_all_day: false
	});
});

it('leaves a time with an explicit zone alone', async () => {
	expect(await htmlEvent('<time datetime="2027-03-05T16:00:00-08:00">4 PM</time>')).toMatchObject({
		start_date: '2027-03-06T00:00:00.000Z',
		is_all_day: false
	});
	expect(parseDateLike('Tue, 01 Jun 2027 18:00:00 GMT')).toBe('2027-06-01T18:00:00.000Z');
	expect(parseDateLike('2027-06-01T18:00:00+0000')).toBe('2027-06-01T18:00:00.000Z');
	expect(parseDateLike('2027-06-01T18:00:00.000Z')).toBe('2027-06-01T18:00:00.000Z');
});

it('dates an RSS event from its mapped start date', async () => {
	const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title>
<item><title>Gathering</title><link>https://example.org/e/1</link><guid>e1</guid><eventDate>2027-03-05 18:00</eventDate></item>
</channel></rss>`;
	const config = { fieldMap: { start_date: 'eventDate' } };
	const parsed = await rssGenericAdapter.parse(rss, config);
	const { records } = await rssGenericAdapter.normalize(parsed.items, 'events', config);
	expect(records[0]).toMatchObject({ start_date: '2027-03-06T02:00:00.000Z', is_all_day: false });
});
