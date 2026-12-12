import { error, fail } from '@sveltejs/kit';
import { pendingPrivacyRequests, resolvePrivacyRequest } from '$lib/server/privacy-review';
import type { Actions, PageServerLoad } from './$types';

function administrator(locals: App.Locals) {
	if (locals.user?.role !== 'admin') error(403, 'Administrator access required.');
	return locals.user;
}

export const load: PageServerLoad = async ({ locals }) => {
	administrator(locals);
	return { requests: await pendingPrivacyRequests() };
};

export const actions: Actions = {
	resolve: async ({ locals, request }) => {
		const reviewer = administrator(locals);
		const data = await request.formData();
		const id = String(data.get('id') ?? '');
		const status = data.get('status');
		const response = String(data.get('response') ?? '').trim();
		if (
			!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ||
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
};
