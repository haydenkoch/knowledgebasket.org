/**
 * How many rows there are over all pages. A page with room left on it is the last
 * one, so its own length already gives the total and the count can be skipped.
 */
export async function pageTotal(
	rowsOnPage: number,
	limit: number,
	offset: number,
	count: () => PromiseLike<number>
): Promise<number> {
	const lastPage = rowsOnPage < limit && (rowsOnPage > 0 || offset === 0);
	return lastPage ? offset + rowsOnPage : count();
}
