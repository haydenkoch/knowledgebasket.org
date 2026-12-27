import { describe, expect, it } from 'vitest';
import { pageNumber, stayOnList } from '../src/lib/server/paging';

const at = (page: number, total: number, query = '') => {
	try {
		stayOnList(new URL(`http://localhost/admin/jobs?page=${page}${query}`), page, total, 25);
	} catch (sent) {
		return (sent as { location: string }).location;
	}
};

it('reads any typed page number as a whole number from 1', () => {
	const read = (value: string) => pageNumber(new URL(`http://localhost/admin/jobs?page=${value}`));
	expect(['0', '-3', 'x', '', '2.5', '4', '1e999', '99999999999'].map(read)).toEqual([
		1, 1, 1, 1, 2, 4, 1, 1_000_000
	]);
});

describe('a page past the end of a list', () => {
	it('opens the last page and keeps the filters', () => {
		expect(at(2, 25, '&search=river&status=draft')).toBe(
			'/admin/jobs?page=1&search=river&status=draft'
		);
		expect(at(9, 60)).toBe('/admin/jobs?page=3');
	});
	it('leaves real pages and an empty list alone', () => {
		expect(at(2, 26)).toBeUndefined();
		expect(at(1, 0)).toBeUndefined();
	});
});
