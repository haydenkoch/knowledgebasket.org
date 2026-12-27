import { getAllOptions, listingChoices } from '$lib/server/taxonomy';
import { storeCoverPicture, validateCoverPicture } from '$lib/server/editor-image';
import type { Actions, PageServerLoad } from './$types';
import { fail, redirect } from '@sveltejs/kit';
import { newListingState } from '$lib/server/publication';
import { createBusiness } from '$lib/server/red-pages';
import { getOrganizationChoices } from '$lib/server/organizations';
import {
	parseString,
	nullableString,
	linesOrNull,
	parseList,
	parseSocialLinks,
	validateRequired,
	detailsCanWait,
	validateHttpUrl
} from '$lib/server/admin-content';
import { adminActions, adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async () => {
	const [organizations, options] = await Promise.all([getOrganizationChoices(), getAllOptions()]);
	return {
		choices: listingChoices('red-pages', options),
		organizations
	};
});

export const actions: Actions = adminActions({
	default: async ({ request, locals }) => {
		const formData = await request.formData();
		const name = parseString(formData, 'name');
		const tribalAffiliation = parseString(formData, 'tribalAffiliation');
		const issues: string[] = [];
		validateRequired(issues, name, 'Add the business name.');
		if (!detailsCanWait(formData))
			validateRequired(issues, tribalAffiliation, 'Add the Tribal affiliation.');
		validateHttpUrl(
			issues,
			nullableString(formData, 'website'),
			'Check the website link. It should start with https://'
		);
		const socialLinks = parseSocialLinks(issues, formData, 'socialLinks');
		validateCoverPicture(issues, formData, 'logoUrl');
		validateCoverPicture(issues, formData);
		const imageUrlsRaw = (formData.get('imageUrls') as string) ?? '';
		const imageUrls = imageUrlsRaw
			? imageUrlsRaw
					.split(/\r?\n/)
					.map((s) => s.trim())
					.filter(Boolean)
			: [];
		if (issues.length > 0) return fail(400, { error: issues[0], issues });
		const state = newListingState('red-pages', formData, locals.user?.id);
		if (state.issue) return fail(400, { error: state.issue });
		const pictureProblem =
			(await storeCoverPicture(formData, 'red-pages', 'logoUrl')) ??
			(await storeCoverPicture(formData, 'red-pages'));
		if (pictureProblem) return fail(400, { error: pictureProblem });

		const serviceArea = nullableString(formData, 'serviceArea');
		const verified = formData.has('verified');
		const business = await createBusiness({
			name,
			description: nullableString(formData, 'description'),
			organizationId: nullableString(formData, 'organizationId'),
			ownerName: nullableString(formData, 'ownerName'),
			serviceType: nullableString(formData, 'serviceType'),
			serviceTypes: parseList(formData, 'serviceTypes'),
			serviceArea,
			tags: parseList(formData, 'tags'),
			tribalAffiliation: tribalAffiliation || null,
			tribalAffiliations: linesOrNull(formData, 'tribalAffiliations'),
			ownershipIdentity: linesOrNull(formData, 'ownershipIdentity'),
			website: nullableString(formData, 'website'),
			email: nullableString(formData, 'email'),
			phone: nullableString(formData, 'phone'),
			address: nullableString(formData, 'address'),
			city: nullableString(formData, 'city'),
			state: nullableString(formData, 'state'),
			zip: nullableString(formData, 'zip'),
			// The public site shows and filters by region, so it always follows the service area.
			region: serviceArea,
			logoUrl: nullableString(formData, 'logoUrl'),
			imageUrl: nullableString(formData, 'imageUrl'),
			imageUrls: imageUrls.length > 0 ? imageUrls : null,
			certifications: linesOrNull(formData, 'certifications'),
			socialLinks,
			...state.fields,
			source: 'admin',
			featured: formData.has('featured'),
			unlisted: formData.has('unlisted'),
			adminNotes: nullableString(formData, 'adminNotes'),
			submittedById: locals.user?.id ?? null,
			verified,
			verifiedAt: verified ? new Date() : null
		});

		throw redirect(303, `/admin/red-pages/${business.id}`);
	}
});
