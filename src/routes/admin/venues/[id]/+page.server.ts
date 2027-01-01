import type { PageServerLoad, Actions } from './$types';
import { parseLines } from '$lib/server/admin-content';
import { error, fail, redirect } from '@sveltejs/kit';
import {
	deleteVenue,
	getVenueById,
	getVenueImpact,
	mergeVenues,
	suggestVenueMatches,
	updateVenue
} from '$lib/server/venues';
import { getOrganizationChoices } from '$lib/server/organizations';
import { getVenueListings } from '$lib/server/linked-listings';
import { loadedRevision, savedElsewhere } from '$lib/server/edit-revision';
import { uploadImage } from '$lib/server/upload';
import { siteAdminActions, siteAdminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = siteAdminLoad(async ({ params }) => {
	const [venue, orgs] = await Promise.all([getVenueById(params.id), getOrganizationChoices()]);
	if (!venue) throw error(404, 'Venue not found');
	const [listings, impact, suggestedMatches] = await Promise.all([
		getVenueListings(params.id),
		getVenueImpact(params.id),
		suggestVenueMatches({
			name: venue.name,
			address: venue.address,
			city: venue.city,
			state: venue.state,
			organizationId: venue.organizationId,
			limit: 6,
			shorterNames: true
		})
	]);
	return {
		venue,
		listings,
		impact,
		suggestedMatches: suggestedMatches.filter((entry) => entry.venue.id !== params.id),
		organizations: orgs
	};
});

export const actions: Actions = siteAdminActions({
	updateVenue: async ({ params, request }) => {
		const fd = await request.formData();
		const name = fd.get('name') as string;
		const aliases = parseLines(fd, 'aliases');
		if (!name?.trim()) return fail(400, { error: 'Name is required' });

		let imageUrl: string | undefined;
		const image = fd.get('image') as File | null;
		if (image && image.size > 0) {
			try {
				imageUrl = await uploadImage(image, 'venues');
			} catch (e) {
				return fail(400, { error: e instanceof Error ? e.message : 'Image upload failed' });
			}
		}

		const saved = await updateVenue(
			params.id,
			{
				name,
				aliases,
				description: (fd.get('description') as string) || null,
				address: (fd.get('address') as string) || null,
				city: (fd.get('city') as string) || null,
				state: (fd.get('state') as string) || null,
				zip: (fd.get('zip') as string) || null,
				website: (fd.get('website') as string) || null,
				venueType: (fd.get('venueType') as string) || null,
				organizationId: (fd.get('organizationId') as string) || null,
				...(imageUrl && { imageUrl })
			},
			loadedRevision(fd)
		);
		if (!saved)
			return (await getVenueById(params.id))
				? fail(409, { error: savedElsewhere })
				: fail(404, { error: 'This venue was deleted, so nothing was saved.' });

		return {
			success: true,
			listingsRenamed: saved.listingsRenamed,
			listingsMoved: saved.listingsMoved,
			pinRemoved: saved.pinRemoved
		};
	},
	mergeVenues: async ({ params, request }) => {
		const fd = await request.formData();
		const mergeIds = fd
			.getAll('mergeId')
			.map((value) => String(value).trim())
			.filter(Boolean);
		if (mergeIds.length === 0) return fail(400, { error: 'Choose at least one venue to merge' });
		await mergeVenues(params.id, mergeIds);
		return { success: true };
	},
	deleteVenue: async ({ params }) => {
		await deleteVenue(params.id);
		throw redirect(303, '/admin/venues');
	}
});
