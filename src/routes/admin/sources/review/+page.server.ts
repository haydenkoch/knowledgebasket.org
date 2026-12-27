import { approveSelection, leftText } from '$lib/server/publication';
import type { Actions, PageServerLoad } from './$types';
import { fail } from '@sveltejs/kit';
import {
	approveNewCandidate,
	bulkRejectCandidates,
	getImportCandidatesForReview
} from '$lib/server/import-candidates';
import { getSourceOpsSchemaHealth } from '$lib/server/source-ops-schema';
import { importEntry } from '$lib/server/review-entries';
import { getSourceChoices } from '$lib/server/sources';
import { adminActions, adminLoad } from '$lib/server/access-control';
import { stayOnList } from '$lib/server/paging';

export const load: PageServerLoad = adminLoad(async ({ url }) => {
	const status = url.searchParams.get('status') ?? 'open';
	const coil = url.searchParams.get('coil') ?? 'all';
	const priority = url.searchParams.get('priority') ?? 'all';
	const dedupeResult = url.searchParams.get('dedupeResult') ?? 'all';
	const sourceId = url.searchParams.get('sourceId') ?? 'all';
	const search = url.searchParams.get('search') ?? '';
	const page = Math.max(1, parseInt(url.searchParams.get('page') ?? '1', 10) || 1);

	const [{ items, total }, sourceOptions, schemaHealth] = await Promise.all([
		getImportCandidatesForReview({
			status,
			coil,
			priority,
			dedupeResult,
			sourceId,
			search,
			page,
			limit: 25
		}),
		getSourceChoices(),
		getSourceOpsSchemaHealth()
	]);

	stayOnList(url, page, total, 25);

	return {
		entries: items.map(importEntry),
		total,
		sourceOptions,
		currentStatus: status,
		currentCoil: coil,
		currentPriority: priority,
		currentDedupeResult: dedupeResult,
		currentSourceId: sourceId,
		currentSearch: search,
		currentPage: page,
		schemaHealth
	};
});

export const actions: Actions = adminActions({
	bulkApprove: async ({ request, locals }) => {
		const fd = await request.formData();
		const ids = fd
			.getAll('candidateId')
			.map((value) => String(value).trim())
			.filter(Boolean);
		if (ids.length === 0) return fail(400, { error: 'Choose at least one import' });
		return approveSelection(ids, locals.user!.id, approveNewCandidate);
	},
	bulkReject: async ({ request, locals }) => {
		const fd = await request.formData();
		const ids = fd
			.getAll('candidateId')
			.map((value) => String(value).trim())
			.filter(Boolean);
		if (ids.length === 0) return fail(400, { error: 'Choose at least one import' });
		const count = await bulkRejectCandidates(ids, locals.user!.id, {
			rejectionReason: ((fd.get('rejectionReason') as string) || 'other') as
				| 'duplicate'
				| 'irrelevant'
				| 'expired'
				| 'low_quality'
				| 'inaccurate'
				| 'incomplete'
				| 'out_of_scope'
				| 'spam'
				| 'other',
			reviewNotes: ((fd.get('reviewNotes') as string) || '').trim() || undefined
		});
		const skipped = new Set(ids).size - count;
		if (skipped)
			return fail(409, {
				error: [count ? `${count} rejected.` : '', leftText(skipped)].filter(Boolean).join(' ')
			});
		return { success: true, count };
	}
});
