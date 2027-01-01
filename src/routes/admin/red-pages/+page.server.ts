import { approveSelection } from '$lib/server/publication';
import type { Actions, PageServerLoad } from './$types';
import {
	approveBusiness,
	bulkDeleteBusinesses,
	bulkRejectBusinesses,
	getBusinessesForAdmin,
	getBusinessStatusCounts
} from '$lib/server/red-pages';
import { adminActions, adminLoad } from '$lib/server/access-control';
import { pageNumber, stayOnList } from '$lib/server/paging';

export const load: PageServerLoad = adminLoad(async ({ url }) => {
	const status = url.searchParams.get('status') ?? 'all';
	const search = url.searchParams.get('search') ?? '';
	const page = pageNumber(url);
	const sort = (url.searchParams.get('sort') ?? 'updated') as 'updated' | 'name';
	const order = (url.searchParams.get('order') ?? 'desc') as 'asc' | 'desc';

	const [{ items, total }, statusCounts] = await Promise.all([
		getBusinessesForAdmin({
			status,
			search,
			page,
			limit: 25,
			sort,
			order
		}),
		getBusinessStatusCounts()
	]);

	stayOnList(url, page, total, 25);
	return {
		businesses: items,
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
	bulkApprove: async ({ request, locals }) => {
		const formData = await request.formData();
		const ids = formData.getAll('ids') as string[];
		if (ids.length === 0) return { success: false };
		return approveSelection(ids, locals.user!.id, approveBusiness, formData.getAll('pending'));
	},
	bulkReject: async ({ request, locals }) => {
		const formData = await request.formData();
		const ids = formData.getAll('ids') as string[];
		const reason = formData.get('reason') as string | null;
		if (ids.length === 0) return { success: false };
		const count = await bulkRejectBusinesses(ids, locals.user!.id, reason ?? undefined);
		return { success: true, count };
	},
	bulkDelete: async ({ request }) => {
		const formData = await request.formData();
		const ids = formData.getAll('ids') as string[];
		if (ids.length === 0) return { success: false };
		const count = await bulkDeleteBusinesses(ids);
		return { success: true, count };
	}
});
