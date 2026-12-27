import type { PageServerLoad, Actions } from './$types';
import { fail, redirect } from '@sveltejs/kit';
import {
	countOrganizationListings,
	createOrganization,
	getOrganizations
} from '$lib/server/organizations';
import { siteAdminActions, siteAdminLoad } from '$lib/server/access-control';
import { stayOnList } from '$lib/server/paging';
import { isAbsoluteHttpUrl } from '$lib/config/public-assets';

export const load: PageServerLoad = siteAdminLoad(async ({ url }) => {
	const requested = Number(url.searchParams.get('page'));
	const currentPage =
		Number.isSafeInteger(requested) && requested > 0 && requested <= 1000000 ? requested : 1;
	const pageSize = 50;
	const search = url.searchParams.get('search') ?? '';
	const sort: 'name' | 'updated' = url.searchParams.get('sort') === 'updated' ? 'updated' : 'name';
	const { orgs, total } = await getOrganizations({
		search,
		page: currentPage,
		limit: pageSize,
		byName: sort === 'name'
	});
	stayOnList(url, currentPage, total, pageSize);
	return {
		organizations: orgs,
		listingCounts: await countOrganizationListings(orgs.map(({ id }) => id)),
		total,
		currentSearch: search,
		currentSort: sort,
		currentPage,
		pageSize
	};
});

export const actions: Actions = siteAdminActions({
	createOrganization: async ({ request }) => {
		const fd = await request.formData();
		const name = fd.get('name') as string;
		if (!name?.trim()) return fail(400, { error: 'Name is required' });
		const website = (fd.get('website') as string | null)?.trim() || undefined;
		if (website && !isAbsoluteHttpUrl(website))
			return fail(400, { error: 'Website must start with http:// or https://.' });

		const created = await createOrganization({
			name,
			description: (fd.get('description') as string) || undefined,
			website,
			email: (fd.get('email') as string) || undefined,
			phone: (fd.get('phone') as string) || undefined,
			orgType: (fd.get('orgType') as string) || undefined,
			region: (fd.get('region') as string) || undefined
		});

		redirect(303, '/admin/organizations/' + created.id);
	}
});
