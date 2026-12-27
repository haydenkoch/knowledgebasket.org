import { loadedRevision } from '$lib/server/edit-revision';
import { getAllOptions, listingChoices } from '$lib/server/taxonomy';
import { publicationIssue, moderationResult } from '$lib/server/publication';
import { notifyDecision } from '$lib/server/submission-updates';
import { storeCoverPicture, validateCoverPicture } from '$lib/server/editor-image';
import type { Actions, PageServerLoad } from './$types';
import { error, fail, redirect } from '@sveltejs/kit';
import {
	deleteBusiness,
	getBusinessById,
	rejectBusiness,
	updateBusiness
} from '$lib/server/red-pages';
import { getOrganizationChoices } from '$lib/server/organizations';
import {
	parseString,
	nullableString,
	linesOrNull,
	parseList,
	parseSocialLinks,
	normalizeStatus,
	validateRequired,
	validateHttpUrl,
	buildModerationFields,
	detailsCanWait
} from '$lib/server/admin-content';
import { extractSubmissionContactFromNotes } from '$lib/server/submission-notes';
import { adminActions, adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async ({ params }) => {
	const [business, organizations, options] = await Promise.all([
		getBusinessById(params.id),
		getOrganizationChoices(),
		getAllOptions()
	]);
	if (!business) throw error(404, 'Listing not found');
	const submissionContact = extractSubmissionContactFromNotes(business.adminNotes);
	return {
		choices: listingChoices('red-pages', options, {
			region: business.region ?? business.serviceArea,
			primary: business.serviceType,
			additional: business.serviceTypes
		}),
		business,
		submissionContext: {
			createdAt: business.createdAt ?? null,
			submitterName: business.submitterName ?? null,
			submitterEmail: business.submitterEmail ?? null,
			contactName: submissionContact.name ?? null,
			contactEmail: business.email ?? submissionContact.email ?? null,
			contactPhone: business.phone ?? submissionContact.phone ?? null
		},
		organizations
	};
});

export const actions: Actions = adminActions({
	update: async ({ params, request, locals }) => {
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
		const pictureProblem =
			(await storeCoverPicture(formData, 'red-pages', 'logoUrl')) ??
			(await storeCoverPicture(formData, 'red-pages'));
		if (pictureProblem) return fail(400, { error: pictureProblem });

		const current = await getBusinessById(params.id);
		if (!current) return fail(404, { error: 'Listing not found' });

		const status = normalizeStatus(
			formData.get('status'),
			['draft', 'pending', 'published', 'rejected'] as const,
			'draft'
		);
		const verified = formData.has('verified');
		const moderationFields = buildModerationFields(current, {
			status,
			reviewerId: locals.user?.id ?? null,
			rejectionReason: nullableString(formData, 'rejectionReason')
		});
		const becomingVerified = verified && !current.verified;

		const serviceArea = nullableString(formData, 'serviceArea');
		const changes = {
			name,
			slug: nullableString(formData, 'slug') ?? current.slug ?? undefined,
			description: nullableString(formData, 'description'),
			organizationId: nullableString(formData, 'organizationId'),
			ownerName: nullableString(formData, 'ownerName'),
			serviceType: nullableString(formData, 'serviceType'),
			serviceTypes: parseList(formData, 'serviceTypes'),
			// Older listings hold a fuller area that the editor doesn't show. Untouched, it stays.
			serviceArea:
				serviceArea && serviceArea === current.region ? current.serviceArea : serviceArea,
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
			adminNotes: nullableString(formData, 'adminNotes'),
			featured: formData.has('featured'),
			unlisted: formData.has('unlisted'),
			verified,
			verifiedAt: verified
				? becomingVerified
					? new Date()
					: current.verifiedAt
						? new Date(current.verifiedAt)
						: null
				: null,
			...moderationFields
		};
		if (status === 'published' && (current.status !== 'published' || !changes.unlisted)) {
			const issue = publicationIssue({ ...changes, kind: 'red-pages' });
			if (issue) return fail(400, { error: issue });
		}
		const saved = await updateBusiness(params.id, changes, undefined, {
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
		return moderationResult(rejectBusiness(params.id, locals.user!.id, reason ?? undefined));
	},
	delete: async ({ params }) => {
		await deleteBusiness(params.id);
		throw redirect(303, '/admin/red-pages');
	}
});
