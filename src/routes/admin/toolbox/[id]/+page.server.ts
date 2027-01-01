import { loadedRevision } from '$lib/server/edit-revision';
import { getAllOptions, listingChoices } from '$lib/server/taxonomy';
import { publicationIssue, moderationResult } from '$lib/server/publication';
import { notifyDecision } from '$lib/server/submission-updates';
import { storeCoverPicture, validateCoverPicture } from '$lib/server/editor-image';
import type { Actions, PageServerLoad } from './$types';
import { error, fail, redirect } from '@sveltejs/kit';
import {
	deleteResource,
	getResourceById,
	rejectResource,
	updateResource
} from '$lib/server/toolbox';
import { getOrganizationChoices } from '$lib/server/organizations';
import {
	parseString,
	nullableString,
	parseDateValue,
	parseList,
	normalizeStatus,
	validateRequired,
	validateHttpUrl,
	buildModerationFields,
	detailsCanWait
} from '$lib/server/admin-content';
import { extractSubmissionContactFromNotes } from '$lib/server/submission-notes';
import { adminActions, adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async ({ params }) => {
	const [resource, organizations, options] = await Promise.all([
		getResourceById(params.id),
		getOrganizationChoices(),
		getAllOptions()
	]);
	if (!resource) throw error(404, 'Resource not found');
	const submissionContact = extractSubmissionContactFromNotes(resource.adminNotes);
	return {
		choices: listingChoices('toolbox', options, {
			primary: resource.category,
			additional: resource.categories
		}),
		resource,
		submissionContext: {
			createdAt: resource.createdAt ?? null,
			submitterName: resource.submitterName ?? null,
			submitterEmail: resource.submitterEmail ?? null,
			contactName: submissionContact.name ?? null,
			contactEmail: submissionContact.email ?? null,
			contactPhone: submissionContact.phone ?? null
		},
		organizations
	};
});

export const actions: Actions = adminActions({
	update: async ({ params, request, locals }) => {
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
		const pictureProblem = await storeCoverPicture(formData, 'toolbox');
		if (pictureProblem) return fail(400, { error: pictureProblem });

		const current = await getResourceById(params.id);
		if (!current) return fail(404, { error: 'Resource not found' });

		const status = normalizeStatus(
			formData.get('status'),
			['draft', 'pending', 'published', 'rejected'] as const,
			'draft'
		);
		const moderationFields = buildModerationFields(current, {
			status,
			reviewerId: locals.user?.id ?? null,
			rejectionReason: nullableString(formData, 'rejectionReason')
		});

		const primaryCategory = nullableString(formData, 'category');
		const extraCategories = parseList(formData, 'categories');
		const categories = [
			...(primaryCategory ? [primaryCategory] : []),
			...(extraCategories ?? [])
		].filter((value, index, array) => array.indexOf(value) === index);

		const changes = {
			title,
			slug: nullableString(formData, 'slug') ?? current.slug ?? undefined,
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
			adminNotes: nullableString(formData, 'adminNotes'),
			featured: formData.has('featured'),
			unlisted: formData.has('unlisted'),
			...moderationFields
		};
		if (status === 'published' && (current.status !== 'published' || !changes.unlisted)) {
			const issue = publicationIssue({ ...changes, kind: 'toolbox' });
			if (issue) return fail(400, { error: issue });
		}
		const saved = await updateResource(params.id, changes, undefined, {
			status: current.status,
			updatedAt: loadedRevision(formData)
		});
		if (!saved)
			return fail(409, {
				error: 'This was saved somewhere else first. Copy your changes before you reload.'
			});

		await notifyDecision(current, status);
		return { success: true };
	},
	reject: async ({ params, request, locals }) => {
		const formData = await request.formData();
		const reason = formData.get('reason') as string | null;
		return moderationResult(rejectResource(params.id, locals.user!.id, reason ?? undefined));
	},
	delete: async ({ params }) => {
		await deleteResource(params.id);
		throw redirect(303, '/admin/toolbox');
	}
});
