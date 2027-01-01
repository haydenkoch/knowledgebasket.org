import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import {
	optionLabels,
	getTags,
	getAllOptions,
	createTag,
	deleteTag,
	createOption,
	deleteOption
} from '$lib/server/taxonomy';
import { siteAdminActions, siteAdminLoad } from '$lib/server/access-control';
export const load: PageServerLoad = siteAdminLoad(async () => {
	const [tags, options] = await Promise.all([getTags(), getAllOptions()]);
	return { tags, options, optionLabels };
});

function invalidChoice(value?: string, key?: string) {
	if (key && ['region', 'audience', 'cost', 'job_sector'].includes(key)) return false;
	return value && /[,\r\n]/.test(value);
}

export const actions: Actions = siteAdminActions({
	// Tags
	createTag: async ({ request }) => {
		const form = await request.formData();
		const label = (form.get('label') as string)?.trim();
		const group = (form.get('group') as string) || 'event_type';
		if (!label) return fail(400, { error: 'Enter an event type.' });
		if (invalidChoice(label) || label?.includes('/'))
			return fail(400, { error: 'Enter one event type without commas or slashes.' });
		await createTag({ label, group, sortOrder: 0 });
		return { success: true };
	},
	deleteTag: async ({ request }) => {
		const form = await request.formData();
		const id = form.get('id') as string;
		if (!id) return fail(400, { error: 'Choose what to change.' });
		await deleteTag(id);
		return { success: true };
	},
	// Options
	createOption: async ({ request }) => {
		const form = await request.formData();
		const key = (form.get('key') as string)?.trim();
		const value = (form.get('value') as string)?.trim();
		const label = (form.get('label') as string)?.trim() || value;
		if (!key || !value) return fail(400, { error: 'Choose a field and enter a choice.' });
		if (!Object.hasOwn(optionLabels, key))
			return fail(400, { error: 'Choose a field from the list.' });
		if (invalidChoice(value, key)) return fail(400, { error: 'Enter one choice without commas.' });
		await createOption({ key, value, label, sortOrder: 0 });
		return { success: true };
	},
	deleteOption: async ({ request }) => {
		const form = await request.formData();
		const id = form.get('id') as string;
		if (!id) return fail(400, { error: 'Choose what to change.' });
		await deleteOption(id);
		return { success: true };
	}
});
