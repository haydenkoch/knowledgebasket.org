import { moderationResult } from '$lib/server/publication';
import type { Actions, PageServerLoad } from './$types';
import { error, fail, redirect } from '@sveltejs/kit';
import {
	approveCandidate,
	archiveCandidate,
	createOrganizationFromCandidate,
	createVenueFromCandidate,
	getCandidateReviewDetail,
	markCandidateNeedsInfo,
	rejectCandidate,
	resolveCandidateMatch,
	updateCandidateEntityLinks
} from '$lib/server/import-candidates';
import { getOrganizationById } from '$lib/server/organizations';
import { importReview } from '$lib/server/review-entries';
import { getSourceOpsSchemaHealth } from '$lib/server/source-ops-schema';
import { getVenueById } from '$lib/server/venues';
import { adminActions, adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async ({ params }) => {
	const [detail, schemaHealth] = await Promise.all([
		getCandidateReviewDetail(params.id),
		getSourceOpsSchemaHealth()
	]);
	if (!detail) throw error(404, 'Import not found');
	return { review: importReview(detail), schemaHealth };
});

export const actions: Actions = adminActions({
	approveAsNew: async ({ params, request, locals }) => {
		const fd = await request.formData();
		const reviewNotes = ((fd.get('reviewNotes') as string) || '').trim() || undefined;
		const result = await moderationResult(
			approveCandidate(params.id, locals.user!.id, {
				reviewNotes,
				allowAmbiguous: true,
				match: { dedupeResult: 'new', matchedCanonicalId: null }
			})
		);
		if ('status' in result) return result;
		throw redirect(303, '/admin/sources/review');
	},
	resolveMatch: async ({ params, request }) => {
		const fd = await request.formData();
		const matchedCanonicalId = (fd.get('matchedCanonicalId') as string | null)?.trim() || null;
		if (!matchedCanonicalId)
			return fail(400, { error: 'Choose the existing listing this import should use' });
		await resolveCandidateMatch(params.id, {
			dedupeResult: 'update',
			matchedCanonicalId,
			reviewNotes: ((fd.get('reviewNotes') as string) || '').trim() || undefined
		});
		return { success: true };
	},
	linkOrganization: async ({ params, request }) => {
		const fd = await request.formData();
		const organizationId = (fd.get('organizationId') as string | null)?.trim() || null;
		if (!organizationId) return fail(400, { error: 'Choose an organization to link' });
		const organization = await getOrganizationById(organizationId);
		if (!organization) return fail(404, { error: 'Organization not found' });
		return moderationResult(
			updateCandidateEntityLinks(params.id, {
				organizationId: organization.id,
				organizationName: organization.name
			})
		);
	},
	linkVenue: async ({ params, request }) => {
		const fd = await request.formData();
		const venueId = (fd.get('venueId') as string | null)?.trim() || null;
		if (!venueId) return fail(400, { error: 'Choose a venue to link' });
		const venue = await getVenueById(venueId);
		if (!venue) return fail(404, { error: 'Venue not found' });
		return moderationResult(
			updateCandidateEntityLinks(params.id, {
				venueId: venue.id,
				venueName: venue.name
			})
		);
	},
	createOrganization: async ({ params, request }) => {
		if ((await request.formData()).get('publishDirectoryEntry') !== 'yes')
			return fail(400, { error: 'Confirm publication in the public directory.' });
		return moderationResult(createOrganizationFromCandidate(params.id));
	},
	createVenue: async ({ params, request }) => {
		if ((await request.formData()).get('publishDirectoryEntry') !== 'yes')
			return fail(400, { error: 'Confirm publication in the public directory.' });
		return moderationResult(createVenueFromCandidate(params.id));
	},
	approveAsUpdate: async ({ params, request, locals }) => {
		const fd = await request.formData();
		const matchedCanonicalId = (fd.get('matchedCanonicalId') as string | null)?.trim() || null;
		const reviewNotes = ((fd.get('reviewNotes') as string) || '').trim() || undefined;
		const result = await moderationResult(
			approveCandidate(params.id, locals.user!.id, {
				reviewNotes,
				allowAmbiguous: true,
				asUpdate: true,
				match: matchedCanonicalId ? { dedupeResult: 'update', matchedCanonicalId } : undefined
			})
		);
		if ('status' in result) return result;
		throw redirect(303, '/admin/sources/review');
	},
	reject: async ({ params, request, locals }) => {
		const fd = await request.formData();
		const result = await moderationResult(
			rejectCandidate(params.id, locals.user!.id, {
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
			})
		);
		if ('status' in result) return result;
		throw redirect(303, '/admin/sources/review');
	},
	needsInfo: async ({ params, request, locals }) => {
		const fd = await request.formData();
		const result = await moderationResult(
			markCandidateNeedsInfo(params.id, locals.user!.id, {
				reviewNotes: ((fd.get('reviewNotes') as string) || '').trim() || undefined
			})
		);
		if ('status' in result) return result;
		throw redirect(303, '/admin/sources/review');
	},
	archive: async ({ params, request, locals }) => {
		const fd = await request.formData();
		const result = await moderationResult(
			archiveCandidate(params.id, locals.user!.id, {
				reviewNotes: ((fd.get('reviewNotes') as string) || '').trim() || undefined
			})
		);
		if ('status' in result) return result;
		throw redirect(303, '/admin/sources/review');
	}
});
