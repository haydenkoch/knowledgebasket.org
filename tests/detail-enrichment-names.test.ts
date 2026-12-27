import { afterEach, expect, it, vi } from 'vitest';
import { enrichNormalizedRecords } from '../src/lib/server/ingestion/detail-enrichment';
import { computeCandidatePriority } from '../src/lib/server/ingestion/status';

vi.mock('node:dns/promises', () => {
	const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
	return { lookup, default: { lookup } };
});
afterEach(() => void vi.unstubAllGlobals());

// The names on an event's page were noted as evidence but never reached the import.
it('fills a missing organizer and venue from the page, and keeps the ones the source gave', async () => {
	const event = {
		'@type': 'Event',
		name: 'Gathering',
		organizer: { name: 'Page Council' },
		location: { name: 'Page Hall' }
	};
	vi.stubGlobal(
		'fetch',
		vi.fn(
			async () =>
				new Response(
					`<html><head><script type="application/ld+json">${JSON.stringify(event)}</script></head></html>`,
					{ headers: { 'content-type': 'text/html' } }
				)
		)
	);
	const record = { coil: 'events', title: 'Gathering', start_date: '2099-01-01' };
	const urls = ['https://example.com/1', 'https://example.com/2'];
	const { records } = await enrichNormalizedRecords(
		{ detailEnrichment: { enabled: true } } as never,
		urls.map((sourceItemUrl) => ({ fields: {}, sourceItemUrl })) as never,
		[
			{ ...record, url: urls[0] },
			{ ...record, url: urls[1], organization_name: 'Feed Council' }
		] as never
	);
	expect(records[0]).toMatchObject({
		organization_name: 'Page Council',
		location_name: 'Page Hall'
	});
	expect(records[1]).toMatchObject({ organization_name: 'Feed Council' });
});

it('ranks what is coming up, not what is over', () => {
	const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
	const event = (days: number) =>
		computeCandidatePriority(5, 'events', { start_date: inDays(days) });
	const grant = (days: number) =>
		computeCandidatePriority(5, 'funding', { deadline: inDays(days) });
	expect([event(3), event(-0.5), event(-20), event(40)]).toEqual([
		'high',
		'high',
		'normal',
		'normal'
	]);
	expect([grant(3), grant(-20)]).toEqual(['high', 'normal']);
});
