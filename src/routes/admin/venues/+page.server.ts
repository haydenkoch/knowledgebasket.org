import type { PageServerLoad, Actions } from './$types';
import { fail, redirect } from '@sveltejs/kit';
import { countVenueEvents, createVenue, getVenues } from '$lib/server/venues';
import { getOrganizationChoices } from '$lib/server/organizations';
import { siteAdminActions, siteAdminLoad } from '$lib/server/access-control';
import { stayOnList } from '$lib/server/paging';

export const load: PageServerLoad = siteAdminLoad(async ({ url }) => {
	const requested = Number(url.searchParams.get('page'));
	const currentPage =
		Number.isSafeInteger(requested) && requested > 0 && requested <= 1000000 ? requested : 1;
	const pageSize = 50;
	const search = url.searchParams.get('search') ?? '';
	const sort: 'name' | 'updated' = url.searchParams.get('sort') === 'updated' ? 'updated' : 'name';
	const [venueResult, orgs] = await Promise.all([
		getVenues({ search, page: currentPage, limit: pageSize, byName: sort === 'name' }),
		getOrganizationChoices()
	]);
	stayOnList(url, currentPage, venueResult.total, pageSize);
	return {
		venues: venueResult.venues,
		eventCounts: await countVenueEvents(venueResult.venues.map(({ id }) => id)),
		total: venueResult.total,
		currentSearch: search,
		currentSort: sort,
		currentPage,
		pageSize,
		organizations: orgs
	};
});

export const actions: Actions = siteAdminActions({
	createVenue: async ({ request }) => {
		const fd = await request.formData();
		const name = fd.get('name') as string;
		if (!name?.trim()) return fail(400, { error: 'Name is required' });

		const created = await createVenue({
			name,
			description: (fd.get('description') as string) || undefined,
			address: (fd.get('address') as string) || undefined,
			city: (fd.get('city') as string) || undefined,
			state: (fd.get('state') as string) || undefined,
			zip: (fd.get('zip') as string) || undefined,
			website: (fd.get('website') as string) || undefined,
			venueType: (fd.get('venueType') as string) || undefined,
			organizationId: (fd.get('organizationId') as string) || undefined
		});

		redirect(303, '/admin/venues/' + created.id);
	}
});
