import { approveSelection } from '$lib/server/publication';
import type { Actions, PageServerLoad } from './$types';
import {
	approveJob,
	bulkDeleteJobs,
	bulkRejectJobs,
	getJobsForAdmin,
	getJobStatusCounts
} from '$lib/server/jobs';
import { adminActions, adminLoad } from '$lib/server/access-control';
import { pageNumber, stayOnList } from '$lib/server/paging';

export const load: PageServerLoad = adminLoad(async ({ url }) => {
	const status = url.searchParams.get('status') ?? 'all';
	const search = url.searchParams.get('search') ?? '';
	const page = pageNumber(url);
	const sort = (url.searchParams.get('sort') ?? 'updated') as 'updated' | 'deadline' | 'title';
	const order = (url.searchParams.get('order') ?? 'desc') as 'asc' | 'desc';

	const [{ items, total }, statusCounts] = await Promise.all([
		getJobsForAdmin({
			status,
			search,
			page,
			limit: 25,
			sort,
			order
		}),
		getJobStatusCounts()
	]);

	stayOnList(url, page, total, 25);
	return {
		jobs: items,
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
		return approveSelection(ids, locals.user!.id, approveJob, formData.getAll('pending'));
	},
	bulkReject: async ({ request, locals }) => {
		const formData = await request.formData();
		const ids = formData.getAll('ids') as string[];
		const reason = formData.get('reason') as string | null;
		if (ids.length === 0) return { success: false };
		const count = await bulkRejectJobs(ids, locals.user!.id, reason ?? undefined);
		return { success: true, count };
	},
	bulkDelete: async ({ request }) => {
		const formData = await request.formData();
		const ids = formData.getAll('ids') as string[];
		if (ids.length === 0) return { success: false };
		const count = await bulkDeleteJobs(ids);
		return { success: true, count };
	}
});
