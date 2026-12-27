import { expect, it } from 'vitest';
import { apiJsonAdapter } from '../src/lib/server/ingestion/adapters/api-json';
import { parseDateLike } from '../src/lib/server/ingestion/shared';
import type { NormalizedFunding } from '../src/lib/server/ingestion/types';

// JSON APIs often give a date as a number: milliseconds or seconds since 1970.
it('a deadline given as a number is read, not dropped', async () => {
	const newYear = '2027-01-01T00:00:00.000Z';
	expect(parseDateLike(1798761600000)).toBe(newYear);
	expect(parseDateLike(1798761600)).toBe(newYear);
	// A bare year or a small count is not a date.
	expect(parseDateLike(2027)).toBeNull();

	const { records } = await apiJsonAdapter.normalize(
		[
			{
				fields: { title: 'Language grant', deadline: 1798761600000 },
				sourceItemId: '1',
				sourceItemUrl: null
			}
		],
		'funding',
		{}
	);
	const [grant] = records as NormalizedFunding[];
	expect(grant).toMatchObject({ deadline: newYear, is_rolling: false });
});
