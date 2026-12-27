import { expect, it } from 'vitest';
import { grantsGovApiAdapter } from '../src/lib/server/ingestion/adapters/grants-gov-api';
import type { NormalizedFunding } from '../src/lib/server/ingestion/types';

// Made-up hits in the shape the adapter already reads. Only an opportunity the
// API marks as posted is open for applications.
it('a closed or archived Grants.gov opportunity is not imported as open', async () => {
	const raw = JSON.stringify({
		items: [
			{ id: '1', title: 'Posted', oppStatus: 'posted' },
			{ id: '2', title: 'Forecasted', oppStatus: 'forecasted' },
			{ id: '3', title: 'Closed', oppStatus: 'closed' },
			{ id: '4', title: 'Archived', oppStatus: 'Archived' }
		]
	});
	const parsed = await grantsGovApiAdapter.parse(raw, {});
	const { records } = await grantsGovApiAdapter.normalize(parsed.items, 'funding', {});
	expect((records as NormalizedFunding[]).map((record) => record.status)).toEqual([
		'open',
		'upcoming',
		'closed',
		'closed'
	]);
});
