import { getAllOptions, listingChoices } from '$lib/server/taxonomy';
import { storeCoverPicture, validateCoverPicture } from '$lib/server/editor-image';
import type { Actions, PageServerLoad } from './$types';
import { eligibilityTypeValue } from '$lib/utils/display';
import { fail, redirect } from '@sveltejs/kit';
import { newListingState } from '$lib/server/publication';
import { adminActions, adminLoad, requirePrivilegedApiUser } from '$lib/server/access-control';
import { createFunding } from '$lib/server/funding';
import { getOrganizationChoices } from '$lib/server/organizations';
import {
	parseString,
	nullableString,
	parseDateValue,
	parseNumberValue,
	parseList,
	validateRequired,
	detailsCanWait,
	validateDateOrder,
	validateNumberOrder,
	validateHttpUrl
} from '$lib/server/admin-content';

export const load: PageServerLoad = adminLoad(async () => {
	const [organizations, options] = await Promise.all([getOrganizationChoices(), getAllOptions()]);
	return {
		choices: listingChoices('funding', options),
		organizations
	};
});

export const actions: Actions = adminActions({
	default: async ({ request, locals }) => {
		const user = requirePrivilegedApiUser(locals);
		const formData = await request.formData();
		const title = parseString(formData, 'title');
		const funderName = parseString(formData, 'funderName');
		const issues: string[] = [];
		validateRequired(issues, title, 'Add a title.');
		if (!detailsCanWait(formData)) validateRequired(issues, funderName, 'Add the funder.');
		validateDateOrder(
			issues,
			parseDateValue(formData, 'openDate'),
			parseDateValue(formData, 'deadline'),
			'The opening date is after the deadline.'
		);
		validateNumberOrder(
			issues,
			parseNumberValue(formData, 'amountMin'),
			parseNumberValue(formData, 'amountMax'),
			'The highest amount is below the lowest amount.'
		);
		validateHttpUrl(
			issues,
			nullableString(formData, 'applyUrl'),
			'Check the application link. It should start with https://'
		);
		validateCoverPicture(issues, formData);
		const imageUrlsRaw = (formData.get('imageUrls') as string) ?? '';
		const imageUrls = imageUrlsRaw
			? imageUrlsRaw
					.split(/\r?\n/)
					.map((s) => s.trim())
					.filter(Boolean)
			: [];
		if (issues.length > 0) return fail(400, { error: issues[0], issues });
		const state = newListingState('funding', formData, user.id);
		if (state.issue) return fail(400, { error: state.issue });
		const pictureProblem = await storeCoverPicture(formData, 'funding');
		if (pictureProblem) return fail(400, { error: pictureProblem });

		const funding = await createFunding({
			title,
			description: nullableString(formData, 'description'),
			funderName: funderName || null,
			organizationId: nullableString(formData, 'organizationId'),
			fundingType: nullableString(formData, 'fundingType'),
			fundingTypes: parseList(formData, 'fundingTypes'),
			eligibilityType: eligibilityTypeValue(nullableString(formData, 'eligibilityType')),
			eligibilityTypes: parseList(formData, 'eligibilityTypes'),
			focusAreas: parseList(formData, 'focusAreas'),
			tags: parseList(formData, 'tags'),
			applicationStatus: parseString(formData, 'applicationStatus') || 'open',
			openDate: parseDateValue(formData, 'openDate'),
			deadline: parseDateValue(formData, 'deadline'),
			awardDate: parseDateValue(formData, 'awardDate'),
			fundingCycleNotes: nullableString(formData, 'fundingCycleNotes'),
			isRecurring: formData.has('isRecurring'),
			recurringSchedule: nullableString(formData, 'recurringSchedule'),
			amountMin: parseNumberValue(formData, 'amountMin'),
			amountMax: parseNumberValue(formData, 'amountMax'),
			amountDescription: nullableString(formData, 'amountDescription'),
			fundingTerm: nullableString(formData, 'fundingTerm'),
			matchRequired: formData.has('matchRequired'),
			matchRequirements: nullableString(formData, 'matchRequirements'),
			eligibleCosts: nullableString(formData, 'eligibleCosts'),
			region: nullableString(formData, 'region'),
			geographicRestrictions: nullableString(formData, 'geographicRestrictions'),
			applyUrl: nullableString(formData, 'applyUrl'),
			contactEmail: nullableString(formData, 'contactEmail'),
			contactName: nullableString(formData, 'contactName'),
			contactPhone: nullableString(formData, 'contactPhone'),
			imageUrl: nullableString(formData, 'imageUrl'),
			imageUrls: imageUrls.length > 0 ? imageUrls : null,
			...state.fields,
			source: 'admin',
			featured: formData.has('featured'),
			unlisted: formData.has('unlisted'),
			adminNotes: nullableString(formData, 'adminNotes'),
			submittedById: user.id
		});

		throw redirect(303, `/admin/funding/${funding.id}`);
	}
});
