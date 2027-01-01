import { getAllOptions, listingChoices } from '$lib/server/taxonomy';
import { storeCoverPicture, validateCoverPicture } from '$lib/server/editor-image';
import type { Actions, PageServerLoad } from './$types';
import { fail, redirect } from '@sveltejs/kit';
import { newListingState } from '$lib/server/publication';
import { createResource } from '$lib/server/toolbox';
import { getOrganizationChoices } from '$lib/server/organizations';
import {
	parseString,
	nullableString,
	parseDateValue,
	parseList,
	validateRequired,
	detailsCanWait,
	validateHttpUrl
} from '$lib/server/admin-content';
import { adminActions, adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async () => {
	const [organizations, options] = await Promise.all([getOrganizationChoices(), getAllOptions()]);
	return {
		choices: listingChoices('toolbox', options),
		organizations
	};
});

export const actions: Actions = adminActions({
	default: async ({ request, locals }) => {
		const formData = await request.formData();
		const title = parseString(formData, 'title');
		const resourceType = parseString(formData, 'resourceType');
		const contentMode = parseString(formData, 'contentMode') || 'link';

		const issues: string[] = [];
		validateRequired(issues, title, 'Add a title.');
		const canWait = detailsCanWait(formData);
		if (!canWait) validateRequired(issues, resourceType, 'Choose a resource type.');
		const externalUrl = nullableString(formData, 'externalUrl');
		const fileUrl = nullableString(formData, 'fileUrl');
		validateCoverPicture(issues, formData);
		const imageUrlsRaw = (formData.get('imageUrls') as string) ?? '';
		const imageUrls = imageUrlsRaw
			? imageUrlsRaw
					.split(/\r?\n/)
					.map((s) => s.trim())
					.filter(Boolean)
			: [];
		if (contentMode === 'link') {
			if (!canWait) validateRequired(issues, externalUrl, 'Add the resource link.');
			validateHttpUrl(
				issues,
				externalUrl,
				'Check the resource link. It should start with https://'
			);
		}
		if (contentMode === 'file') {
			if (!canWait) validateRequired(issues, fileUrl, 'Add the file link.');
			validateHttpUrl(issues, fileUrl, 'Check the file link. It should start with https://');
		}
		if (!canWait && contentMode === 'hosted' && !nullableString(formData, 'body')) {
			issues.push('Write the resource content.');
		}
		if (issues.length > 0) return fail(400, { error: issues[0], issues });
		const state = newListingState('toolbox', formData, locals.user?.id);
		if (state.issue) return fail(400, { error: state.issue });
		const pictureProblem = await storeCoverPicture(formData, 'toolbox');
		if (pictureProblem) return fail(400, { error: pictureProblem });

		const primaryCategory = nullableString(formData, 'category');
		const extraCategories = parseList(formData, 'categories');
		const categories = [
			...(primaryCategory ? [primaryCategory] : []),
			...(extraCategories ?? [])
		].filter((value, index, array) => array.indexOf(value) === index);
		const resource = await createResource({
			title,
			description: nullableString(formData, 'description'),
			body: nullableString(formData, 'body'),
			sourceName: nullableString(formData, 'sourceName'),
			organizationId: nullableString(formData, 'organizationId'),
			resourceType,
			mediaType: nullableString(formData, 'mediaType') ?? (resourceType || null),
			category: primaryCategory,
			categories: categories.length > 0 ? categories : null,
			tags: parseList(formData, 'tags'),
			contentMode,
			externalUrl,
			fileUrl,
			imageUrl: nullableString(formData, 'imageUrl'),
			imageUrls: imageUrls.length > 0 ? imageUrls : null,
			author: nullableString(formData, 'author'),
			publishDate: parseDateValue(formData, 'publishDate'),
			lastReviewedAt: parseDateValue(formData, 'lastReviewedAt'),
			...state.fields,
			source: 'admin',
			featured: formData.has('featured'),
			unlisted: formData.has('unlisted'),
			adminNotes: nullableString(formData, 'adminNotes'),
			submittedById: locals.user?.id ?? null
		});

		throw redirect(303, `/admin/toolbox/${resource.id}`);
	}
});
