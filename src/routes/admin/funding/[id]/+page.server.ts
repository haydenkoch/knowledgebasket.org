import { loadedRevision } from '$lib/server/edit-revision';
import { getAllOptions, listingChoices } from '$lib/server/taxonomy';
import { publicationIssue, moderationResult } from '$lib/server/publication';
import { notifyDecision } from '$lib/server/submission-updates';
import { storeCoverPicture, validateCoverPicture } from '$lib/server/editor-image';
import type { Actions, PageServerLoad } from './$types';
import { eligibilityTypeValue } from '$lib/utils/display';
import { error, fail, redirect } from '@sveltejs/kit';
import { adminActions, adminLoad, requirePrivilegedApiUser } from '$lib/server/access-control';
import { deleteFunding, getFundingById, rejectFunding, updateFunding } from '$lib/server/funding';
import { getOrganizationChoices } from '$lib/server/organizations';
import {
	parseString,
	nullableString,
	parseDateValue,
	parseNumberValue,
	parseList,
	normalizeStatus,
	validateRequired,
	validateDateOrder,
	validateNumberOrder,
	validateHttpUrl,
	buildModerationFields,
	resolveEditedStatus,
	detailsCanWait
} from '$lib/server/admin-content';
import { extractSubmissionContactFromNotes } from '$lib/server/submission-notes';

export const load: PageServerLoad = adminLoad(async ({ params }) => {
	const [funding, organizations, options] = await Promise.all([
		getFundingById(params.id),
		getOrganizationChoices(),
		getAllOptions()
	]);
	if (!funding) throw error(404, 'Funding item not found');
	const submissionContact = extractSubmissionContactFromNotes(funding.adminNotes);
	return {
		choices: listingChoices('funding', options, {
			region: funding.region,
			primary: funding.fundingType,
			additional: funding.fundingTypes
		}),
		funding,
		submissionContext: {
			createdAt: funding.createdAt ?? null,
			submitterName: funding.submitterName ?? null,
			submitterEmail: funding.submitterEmail ?? null,
			contactName: funding.contactName ? null : (submissionContact.name ?? null),
			contactEmail: funding.contactEmail ? null : (submissionContact.email ?? null),
			contactPhone: funding.contactPhone ? null : (submissionContact.phone ?? null)
		},
		organizations
	};
});

export const actions: Actions = adminActions({
	update: async ({ params, request, locals }) => {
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
		const pictureProblem = await storeCoverPicture(formData, 'funding');
		if (pictureProblem) return fail(400, { error: pictureProblem });

		const current = await getFundingById(params.id);
		if (!current) return fail(404, { error: 'Funding item not found' });

		const status = resolveEditedStatus(
			normalizeStatus(
				formData.get('status'),
				['draft', 'pending', 'published', 'closed', 'rejected', 'cancelled'] as const,
				'draft'
			),
			current.status,
			nullableString(formData, 'loadedStatus')
		);
		const moderationFields = buildModerationFields(current, {
			status,
			reviewerId: user.id,
			rejectionReason: nullableString(formData, 'rejectionReason'),
			allowCancelled: true,
			preservePublishedOnCancel: true
		});

		const changes = {
			title,
			slug: nullableString(formData, 'slug') ?? current.slug ?? undefined,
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
			adminNotes: nullableString(formData, 'adminNotes'),
			featured: formData.has('featured'),
			unlisted: formData.has('unlisted'),
			...moderationFields
		};
		if (status === 'published' && (current.status !== 'published' || !changes.unlisted)) {
			const issue = publicationIssue({ ...changes, kind: 'funding' });
			if (issue) return fail(400, { error: issue });
		}
		const saved = await updateFunding(params.id, changes, undefined, {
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
		const user = requirePrivilegedApiUser(locals);
		const formData = await request.formData();
		const reason = formData.get('reason') as string | null;
		return moderationResult(rejectFunding(params.id, user.id, reason ?? undefined));
	},
	delete: async ({ params, locals }) => {
		requirePrivilegedApiUser(locals);
		await deleteFunding(params.id);
		throw redirect(303, '/admin/funding');
	}
});
