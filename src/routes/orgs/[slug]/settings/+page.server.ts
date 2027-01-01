import { error, fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import {
	canManageOrganizationSettings,
	getOrganizationWorkspaceContext
} from '$lib/server/organization-access';
import { updateOrganization } from '$lib/server/organizations';
import { isAbsoluteHttpUrl } from '$lib/config/public-assets';

export const load: PageServerLoad = async ({ locals, params }) => {
	const context = await getOrganizationWorkspaceContext(params.slug, locals.user?.id);
	if (!canManageOrganizationSettings(context.membership.role)) {
		throw error(403, 'You do not have permission to edit organization settings.');
	}

	return context;
};

export const actions: Actions = {
	save: async ({ locals, params, request }) => {
		const context = await getOrganizationWorkspaceContext(params.slug, locals.user?.id);
		if (!canManageOrganizationSettings(context.membership.role)) {
			// `values: null` keeps `values` in the action's result type for the page.
			return fail(403, {
				error: 'You do not have permission to edit organization settings.',
				values: null
			});
		}

		const formData = await request.formData();
		const text = (field: string) => formData.get(field)?.toString().trim() ?? '';
		// Sent back with an error so the form keeps what was typed.
		const values = {
			name: text('name'),
			description: text('description'),
			website: text('website'),
			email: text('email'),
			phone: text('phone'),
			region: text('region')
		};
		if (!values.name) return fail(400, { error: 'Organization name is required.', values });
		if (values.website && !isAbsoluteHttpUrl(values.website)) {
			return fail(400, { error: 'Website must start with http:// or https://.', values });
		}

		await updateOrganization(context.organization.id, {
			name: values.name,
			description: values.description || null,
			website: values.website || null,
			email: values.email || null,
			phone: values.phone || null,
			region: values.region || null
		});

		return { success: true };
	}
};
