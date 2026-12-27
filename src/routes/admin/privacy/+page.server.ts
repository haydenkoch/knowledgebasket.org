import { isUuid } from '$lib/server/uuid';
import { error, fail } from '@sveltejs/kit';
import { pendingPrivacyRequests, resolvePrivacyRequest } from '$lib/server/privacy-review';
import type { Actions, PageServerLoad } from './$types';
import { adminActions, adminLoad } from '$lib/server/access-control';
import { countPendingAccountErasures, retryPendingAccountErasures } from '$lib/server/privacy';

function administrator(locals: App.Locals) {
	if (locals.user?.role !== 'admin') error(403, 'Administrator access required.');
	return locals.user;
}

export const load: PageServerLoad = adminLoad(async ({ locals }) => {
	administrator(locals);
	const [requests, pendingErasures] = await Promise.all([
		pendingPrivacyRequests(),
		countPendingAccountErasures()
	]);
	return { requests, pendingErasures };
});

export const actions: Actions = adminActions({
	retryErasures: async ({ locals }) => {
		administrator(locals);
		const remaining = await retryPendingAccountErasures();
		if (remaining)
			return fail(503, { error: `${remaining} deleted accounts still have files in storage.` });
		return { retried: true };
	},
	resolve: async ({ locals, request }) => {
		const reviewer = administrator(locals);
		const data = await request.formData();
		const id = String(data.get('id') ?? '');
		const status = data.get('status');
		const response = String(data.get('response') ?? '').trim();
		if (
			!isUuid(id) ||
			(status !== 'fulfilled' && status !== 'declined') ||
			!response ||
			response.length > 2000
		)
			return fail(400, {
				error: 'Choose an outcome and write a response of up to 2,000 characters.'
			});
		const saved = await resolvePrivacyRequest(id, status, response, reviewer.id);
		if (!saved) return fail(409, { error: 'This request is no longer open.' });
		return { success: true };
	}
});
