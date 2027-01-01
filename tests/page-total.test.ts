import { expect, it, vi } from 'vitest';
import { pageTotal } from '../src/lib/server/page-total';

it.each([
	['an empty first page', 0, 25, 0, 0, false],
	['a first page with room left', 3, 25, 0, 3, false],
	['a later page with room left', 3, 25, 50, 53, false],
	['a full page', 25, 25, 0, 80, true],
	['a page past the end', 0, 25, 100, 80, true],
	['a page of no rows', 0, 0, 0, 80, true]
])('%s', async (_, rowsOnPage, limit, offset, total, counted) => {
	const count = vi.fn(async () => 80);
	expect(await pageTotal(rowsOnPage, limit, offset, count)).toBe(total);
	expect(count).toHaveBeenCalledTimes(counted ? 1 : 0);
});
