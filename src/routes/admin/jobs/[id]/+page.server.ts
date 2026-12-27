import { loadedRevision } from '$lib/server/edit-revision';
import { getAllOptions, listingChoices } from '$lib/server/taxonomy';
import { publicationIssue, moderationResult } from '$lib/server/publication';
import { notifyDecision } from '$lib/server/submission-updates';
import { storeCoverPicture, validateCoverPicture } from '$lib/server/editor-image';
import type { Actions, PageServerLoad } from './$types';
import { error, fail, redirect } from '@sveltejs/kit';
import { deleteJob, getJobById, rejectJob, updateJob } from '$lib/server/jobs';
import { getOrganizationChoices } from '$lib/server/organizations';
import {
	parseString,
	nullableString,
	parseDateValue,
	parseNumberValue,
	parseList,
	normalizeStatus,
	validateRequired,
	validateHttpUrl,
	validateNumberOrder,
	buildModerationFields,
	resolveEditedStatus,
	detailsCanWait
} from '$lib/server/admin-content';
import { extractSubmissionContactFromNotes } from '$lib/server/submission-notes';
import { adminActions, adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async ({ params }) => {
	const [job, organizations, options] = await Promise.all([
		getJobById(params.id),
		getOrganizationChoices(),
		getAllOptions()
	]);
	if (!job) throw error(404, 'Job not found');
	const submissionContact = extractSubmissionContactFromNotes(job.adminNotes);
	return {
		choices: listingChoices('jobs', options, { region: job.region, primary: job.sector }),
		job,
		submissionContext: {
			createdAt: job.createdAt ?? null,
			submitterName: job.submitterName ?? null,
			submitterEmail: job.submitterEmail ?? null,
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
		const pictureProblem = await storeCoverPicture(formData, 'jobs');
		if (pictureProblem) return fail(400, { error: pictureProblem });

		const current = await getJobById(params.id);
		if (!current) return fail(404, { error: 'Job not found' });

		const status = resolveEditedStatus(
			normalizeStatus(
				formData.get('status'),
				['draft', 'pending', 'published', 'closed', 'rejected'] as const,
				'draft'
			),
			current.status,
			nullableString(formData, 'loadedStatus')
		);
		const moderationFields = buildModerationFields(current, {
			status,
			reviewerId: locals.user?.id ?? null,
			rejectionReason: nullableString(formData, 'rejectionReason')
		});

		const changes = {
			title,
			slug: nullableString(formData, 'slug') ?? current.slug ?? undefined,
			description: nullableString(formData, 'description'),
			qualifications: nullableString(formData, 'qualifications'),
			employerName: employerName || null,
			organizationId: nullableString(formData, 'organizationId'),
			jobType: nullableString(formData, 'jobType'),
			seniority: nullableString(formData, 'seniority'),
			sector: nullableString(formData, 'sector'),
			sectors: parseList(formData, 'sectors') ?? current.sectors ?? null,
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
			adminNotes: nullableString(formData, 'adminNotes'),
			featured: formData.has('featured'),
			unlisted: formData.has('unlisted'),
			...moderationFields
		};
		if (status === 'published' && (current.status !== 'published' || !changes.unlisted)) {
			const issue = publicationIssue({ ...changes, kind: 'jobs' });
			if (issue) return fail(400, { error: issue });
		}
		const saved = await updateJob(params.id, changes, undefined, {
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
		return moderationResult(rejectJob(params.id, locals.user!.id, reason ?? undefined));
	},
	delete: async ({ params }) => {
		await deleteJob(params.id);
		throw redirect(303, '/admin/jobs');
	}
});
