import { fail, redirect } from '@sveltejs/kit';
import { approveSelection } from '$lib/server/publication';
import type { PageServerLoad, Actions } from './$types';
import {
	getEventsForAdmin,
	approveEvent,
	bulkRejectEvents,
	bulkDeleteEvents,
	getEventStatusCounts
} from '$lib/server/events';
import { createList, getAllListsWithCounts, getListByTitle } from '$lib/server/event-lists';
import { adminActions, adminLoad } from '$lib/server/access-control';
import { pageNumber, stayOnList } from '$lib/server/paging';

export const load: PageServerLoad = adminLoad(async ({ url }) => {
	const tab = url.searchParams.get('tab') === 'lists' ? 'lists' : 'queue';
	const status = url.searchParams.get('status') ?? 'all';
	const search = url.searchParams.get('search') ?? '';
	const page = pageNumber(url);
	const sort = (url.searchParams.get('sort') ?? 'updated') as 'updated' | 'start' | 'title';
	const order = (url.searchParams.get('order') ?? 'desc') as 'asc' | 'desc';

	const [{ events, total }, statusCounts, lists] = await Promise.all([
		getEventsForAdmin({
			status,
			search,
			page,
			limit: 25,
			sort,
			order
		}),
		getEventStatusCounts(),
		tab === 'lists' ? getAllListsWithCounts() : []
	]);
	stayOnList(url, page, total, 25);
	return {
		currentTab: tab,
		events,
		lists,
		total,
		statusCounts,
		currentStatus: status,
		currentSearch: search,
		currentPage: page,
		currentSort: sort,
		currentOrder: order
	};
});

export const actions: Actions = adminActions({
	createList: async ({ request }) => {
		const formData = await request.formData();
		const title = (formData.get('title') as string | null)?.trim();
		const rawSlug = (formData.get('slug') as string | null)?.trim();
		const slug = (rawSlug || title || 'list').toLowerCase().replace(/[^a-z0-9-]/g, '-');
		if (!title) return { success: false, error: 'Give the list a name.' };
		const list = (await getListByTitle(title)) ? null : await createList({ title, slug });
		if (!list)
			return fail(409, { error: 'A list with this name or address exists. Choose another.' });
		redirect(303, `/admin/events/lists/${list.id}`);
	},
	bulkApprove: async ({ request, locals }) => {
		const formData = await request.formData();
		const ids = formData.getAll('ids') as string[];
		if (ids.length === 0) return { success: false };
		return approveSelection(ids, locals.user!.id, approveEvent, formData.getAll('pending'));
	},
	bulkReject: async ({ request, locals }) => {
		const formData = await request.formData();
		const ids = formData.getAll('ids') as string[];
		const reason = formData.get('reason') as string | null;
		if (ids.length === 0) return { success: false };
		const count = await bulkRejectEvents(ids, locals.user!.id, reason ?? undefined);
		return { success: true, count };
	},
	bulkDelete: async ({ request }) => {
		const formData = await request.formData();
		const ids = formData.getAll('ids') as string[];
		if (ids.length === 0) return { success: false };
		const count = await bulkDeleteEvents(ids);
		return { success: true, count };
	}
});
