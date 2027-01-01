import type { PageServerLoad, Actions } from './$types';
import { parseLines } from '$lib/server/admin-content';
import { error, fail, redirect } from '@sveltejs/kit';
import {
	getOrganizationImpact,
	getOrganizationById,
	mergeOrganizations,
	suggestOrganizationMatches,
	updateOrganization,
	deleteOrganization
} from '$lib/server/organizations';
import {
	ClaimError,
	listOrganizationClaimRequests,
	reviewOrganizationClaimRequest
} from '$lib/server/organization-access';
import { getOrganizationListings } from '$lib/server/linked-listings';
import { loadedRevision, savedElsewhere } from '$lib/server/edit-revision';
import { uploadImage } from '$lib/server/upload';
import { siteAdminActions, siteAdminLoad } from '$lib/server/access-control';
import { isAbsoluteHttpUrl } from '$lib/config/public-assets';

export const load: PageServerLoad = siteAdminLoad(async ({ params }) => {
	const org = await getOrganizationById(params.id);
	if (!org) throw error(404, 'Organization not found');
	const [listings, impact, suggestedMatches, claimRequests] = await Promise.all([
		getOrganizationListings(params.id),
		getOrganizationImpact(params.id),
		suggestOrganizationMatches({
			name: org.name,
			website: org.website,
			city: org.city,
			state: org.state,
			address: org.address,
			limit: 6,
			shorterNames: true
		}),
		listOrganizationClaimRequests(params.id)
	]);
	return {
		organization: org,
		listings,
		impact,
		claimRequests,
		suggestedMatches: suggestedMatches.filter((entry) => entry.organization.id !== params.id)
	};
});

export const actions: Actions = siteAdminActions({
	updateOrganization: async ({ params, request }) => {
		const fd = await request.formData();
		const name = fd.get('name') as string;
		const aliases = parseLines(fd, 'aliases');
		if (!name?.trim()) return fail(400, { error: 'Name is required' });
		// The service would store a non-web address as empty; say so instead of losing it.
		const website = (fd.get('website') as string | null)?.trim() || null;
		if (website && !isAbsoluteHttpUrl(website))
			return fail(400, { error: 'Website must start with http:// or https://.' });

		let logoUrl: string | undefined;
		const logo = fd.get('logo') as File | null;
		if (logo && logo.size > 0) {
			try {
				logoUrl = await uploadImage(logo, 'organizations');
			} catch (e) {
				return fail(400, { error: e instanceof Error ? e.message : 'Logo upload failed' });
			}
		}

		const saved = await updateOrganization(
			params.id,
			{
				name,
				aliases,
				description: (fd.get('description') as string) || null,
				website,
				email: (fd.get('email') as string) || null,
				phone: (fd.get('phone') as string) || null,
				orgType: (fd.get('orgType') as string) || null,
				region: (fd.get('region') as string) || null,
				address: (fd.get('address') as string) || null,
				city: (fd.get('city') as string) || null,
				state: (fd.get('state') as string) || null,
				zip: (fd.get('zip') as string) || null,
				...(logoUrl && { logoUrl })
			},
			loadedRevision(fd),
			{ nameOnListings: true }
		);
		if (!saved)
			return (await getOrganizationById(params.id))
				? fail(409, { error: savedElsewhere })
				: fail(404, { error: 'This organization was deleted, so nothing was saved.' });

		return { success: true, listingsRenamed: saved.listingsRenamed };
	},
	mergeOrganizations: async ({ params, request }) => {
		const fd = await request.formData();
		const mergeIds = fd
			.getAll('mergeId')
			.map((value) => String(value).trim())
			.filter(Boolean);
		if (mergeIds.length === 0)
			return fail(400, { error: 'Choose at least one organization to merge' });
		if (mergeIds.every((id) => id === params.id))
			return fail(400, { error: 'An organization cannot be merged into itself' });
		await mergeOrganizations(params.id, mergeIds);
		return { success: true };
	},
	reviewClaim: async ({ locals, params, request }) => {
		const fd = await request.formData();
		const claimRequestId = String(fd.get('claimRequestId') ?? '').trim();
		const status = String(fd.get('status') ?? '').trim();
		const reviewNotes = String(fd.get('reviewNotes') ?? '').trim();
		if (!claimRequestId) return fail(400, { error: 'Claim request is required.' });
		if (status !== 'approved' && status !== 'denied') {
			return fail(400, { error: 'Choose an approval decision.' });
		}

		let stored;
		try {
			stored = await reviewOrganizationClaimRequest({
				claimRequestId,
				organizationId: params.id,
				reviewerId: locals.user!.id,
				status,
				reviewNotes,
				membershipRole: 'owner'
			});
		} catch (err) {
			if (err instanceof ClaimError) return fail(409, { error: err.message });
			throw err;
		}
		// Another review decided first: say what was stored instead of reporting this one.
		if (stored.status !== status || stored.reviewedById !== locals.user!.id) {
			return fail(409, {
				error: `This claim was already ${stored.status === 'denied' ? 'rejected' : stored.status}.`
			});
		}

		return { success: true };
	},
	deleteOrganization: async ({ params }) => {
		await deleteOrganization(params.id);
		throw redirect(303, '/admin/organizations');
	}
});
