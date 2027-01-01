import { redirect } from '@sveltejs/kit';

/** The page asked for in the address: a whole number from 1, whatever was typed. */
export function pageNumber(url: URL) {
	return Math.min(1_000_000, Math.max(1, parseInt(url.searchParams.get('page') ?? '', 10) || 1));
}

/** A page past the end, such as after deleting everything on the last one, opens the last page. */
export function stayOnList(url: URL, page: number, total: number, pageSize: number) {
	const last = Math.max(1, Math.ceil(total / pageSize));
	if (!(page > last)) return;
	const params = new URLSearchParams(url.searchParams);
	params.set('page', String(last));
	redirect(302, `${url.pathname}?${params}`);
}
