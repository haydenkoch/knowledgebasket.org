import { getAllOptions, listingChoices } from '$lib/server/taxonomy';
import { storeCoverPicture, validateCoverPicture } from '$lib/server/editor-image';
import type { Actions, PageServerLoad } from './$types';
import { fail, redirect } from '@sveltejs/kit';
import { newListingState } from '$lib/server/publication';
import { createJob } from '$lib/server/jobs';
import { getOrganizationChoices } from '$lib/server/organizations';
import {
	parseString,
	nullableString,
	parseDateValue,
	parseNumberValue,
	parseList,
	validateRequired,
	detailsCanWait,
	validateHttpUrl,
	validateNumberOrder
} from '$lib/server/admin-content';
import { adminActions, adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async () => {
	const [organizations, options] = await Promise.all([getOrganizationChoices(), getAllOptions()]);
	return {
		choices: listingChoices('jobs', options),
		organizations
	};
});

export const actions: Actions = adminActions({
	default: async ({ request, locals }) => {
		const formData = await request.formData();
		const title = parseString(formData, 'title');
		const employerName = parseString(formData, 'employerName');
		const issues: string[] = [];
		validateRequired(issues, title, 'Add a title.');
		if (!detailsCanWait(formData)) validateRequired(issues, employerName, 'Add the employer.');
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
		validateNumberOrder(
			issues,
			parseNumberValue(formData, 'compensationMin'),
			parseNumberValue(formData, 'compensationMax'),
			'The highest pay is below the lowest pay.'
		);
		if (issues.length > 0) return fail(400, { error: issues[0], issues });
		const state = newListingState('jobs', formData, locals.user?.id);
		if (state.issue) return fail(400, { error: state.issue });
		const pictureProblem = await storeCoverPicture(formData, 'jobs');
		if (pictureProblem) return fail(400, { error: pictureProblem });

		const job = await createJob({
			title,
			description: nullableString(formData, 'description'),
			qualifications: nullableString(formData, 'qualifications'),
			employerName: employerName || null,
			organizationId: nullableString(formData, 'organizationId'),
			jobType: nullableString(formData, 'jobType'),
			seniority: nullableString(formData, 'seniority'),
			sector: nullableString(formData, 'sector'),
			sectors: parseList(formData, 'sector'),
			department: nullableString(formData, 'department'),
			tags: parseList(formData, 'tags'),
			workArrangement: nullableString(formData, 'workArrangement'),
			location: nullableString(formData, 'location'),
			address: nullableString(formData, 'address'),
			city: nullableString(formData, 'city'),
			state: nullableString(formData, 'state'),
			zip: nullableString(formData, 'zip'),
			region: nullableString(formData, 'region'),
			compensationType: nullableString(formData, 'compensationType'),
			compensationMin: parseNumberValue(formData, 'compensationMin'),
			compensationMax: parseNumberValue(formData, 'compensationMax'),
			compensationDescription: nullableString(formData, 'compensationDescription'),
			benefits: nullableString(formData, 'benefits'),
			applyUrl: nullableString(formData, 'applyUrl'),
			applicationDeadline: parseDateValue(formData, 'applicationDeadline'),
			openUntilFilled: formData.has('openUntilFilled'),
			applicationInstructions: nullableString(formData, 'applicationInstructions'),
			indigenousPriority: formData.has('indigenousPriority'),
			tribalPreference: nullableString(formData, 'tribalPreference'),
			imageUrl: nullableString(formData, 'imageUrl'),
			imageUrls: imageUrls.length > 0 ? imageUrls : null,
			...state.fields,
			source: 'admin',
			featured: formData.has('featured'),
			unlisted: formData.has('unlisted'),
			adminNotes: nullableString(formData, 'adminNotes'),
			submittedById: locals.user?.id ?? null
		});

		throw redirect(303, `/admin/jobs/${job.id}`);
	}
});
