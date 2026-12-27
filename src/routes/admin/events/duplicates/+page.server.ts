import type { PageServerLoad, Actions } from './$types';
import { fail } from '@sveltejs/kit';
import { findDuplicates, mergeEvents, SeriesCycleError } from '$lib/server/events';
import { PublicationError } from '$lib/server/publication';
import { adminActions, adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async () => {
	const groups = await findDuplicates(0.3);
	return { groups };
});

export const actions: Actions = adminActions({
	merge: async ({ request }) => {
		const fd = await request.formData();
		const keeperId = fd.get('keeperId') as string;
		const mergeIds = (fd.getAll('mergeIds') as string[]).filter((id) => id !== keeperId);

		if (!keeperId) return fail(400, { error: 'Choose the event to keep.' });
		if (mergeIds.length === 0) return fail(400, { error: 'There is no other event to merge.' });

		let result: Awaited<ReturnType<typeof mergeEvents>>;
		try {
			result = await mergeEvents(keeperId, mergeIds);
		} catch (err) {
			if (err instanceof SeriesCycleError || err instanceof PublicationError)
				return fail(409, { error: err.message });
			throw err;
		}
		if (!result) return fail(400, { error: 'That event is gone. Refresh to see what is left.' });
		return { success: true };
	}
});
