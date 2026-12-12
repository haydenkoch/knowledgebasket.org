import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import {
	optionLabels,
	getOptionById,
	getTags,
	getAllOptions,
	createTag,
	updateTag,
	deleteTag,
	createOption,
	updateOption,
	deleteOption
} from '$lib/server/taxonomy';
export const load: PageServerLoad = async () => {
	const [tags, options] = await Promise.all([getTags(), getAllOptions()]);
	return { tags, options, optionLabels };
};

function invalidChoice(value?: string, key?: string) {
	if (key && ['region', 'audience', 'cost', 'job_sector'].includes(key)) return false;
	return value && /[,\r\n]/.test(value);
}

export const actions: Actions = {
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
	updateTag: async ({ request }) => {
		const form = await request.formData();
		const id = form.get('id') as string;
		const label = (form.get('label') as string)?.trim();
		const group = (form.get('group') as string)?.trim();
		if (!id) return { success: false, error: 'ID required' };
		if (invalidChoice(label) || label?.includes('/'))
			return fail(400, { error: 'Enter one event type without commas or slashes.' });
		await updateTag(id, { label: label || undefined, group: group || undefined });
		return { success: true };
	},
	deleteTag: async ({ request }) => {
		const form = await request.formData();
		const id = form.get('id') as string;
		if (!id) return { success: false, error: 'ID required' };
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
	updateOption: async ({ request }) => {
		const form = await request.formData();
		const id = form.get('id') as string;
		const value = (form.get('value') as string)?.trim();
		const label = (form.get('label') as string)?.trim();
		if (!id) return { success: false, error: 'ID required' };
		if (value && invalidChoice(value, (await getOptionById(id))?.key))
			return fail(400, { error: 'Enter one choice without commas.' });
		await updateOption(id, { value: value || undefined, label: label || undefined });
		return { success: true };
	},
	deleteOption: async ({ request }) => {
		const form = await request.formData();
		const id = form.get('id') as string;
		if (!id) return { success: false, error: 'ID required' };
		await deleteOption(id);
		return { success: true };
	}
};
