import { publicationIssue } from '$lib/server/publication';
import { error, fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { parseDateValue } from '$lib/server/admin-content';
import { createJob, getJobsByOrganizationIdForWorkspace } from '$lib/server/jobs';
import {
	canManageOrganization,
	getOrganizationWorkspaceContext
} from '$lib/server/organization-access';

export const load: PageServerLoad = async ({ locals, params }) => {
	const context = await getOrganizationWorkspaceContext(params.slug, locals.user?.id);
	if (!canManageOrganization(context.membership.role)) {
		throw error(403, 'You do not have permission to manage organization jobs.');
	}

	const jobs = await getJobsByOrganizationIdForWorkspace(context.organization.id);
	return {
		...context,
		jobs: jobs.map(({ id, title, status }) => ({ id, title, status }))
	};
};

export const actions: Actions = {
	create: async ({ locals, params, request }) => {
		const context = await getOrganizationWorkspaceContext(params.slug, locals.user?.id);
		if (!canManageOrganization(context.membership.role)) {
			return fail(403, { error: 'You do not have permission to create organization jobs.' });
		}

		const formData = await request.formData();
		const title = formData.get('title')?.toString().trim() ?? '';
		if (!title) return fail(400, { error: 'Job title is required.' });

		const submission = {
			title,
			description: formData.get('description')?.toString().trim() || null,
			employerName: context.organization.name,
			organizationId: context.organization.id,
			applyUrl: formData.get('applyUrl')?.toString().trim() || null,
			applicationDeadline: parseDateValue(formData, 'applicationDeadline'),
			openUntilFilled: formData.has('openUntilFilled'),
			location: formData.get('location')?.toString().trim() || null,
			status: 'pending' as const,
			source: 'organization_workspace',
			submittedById: locals.user?.id ?? null,
			reviewedById: null
		};
		const issue = publicationIssue({ ...submission, kind: 'jobs' });
		if (issue) return fail(400, { error: issue });
		await createJob(submission);
		return { success: true };
	}
};
