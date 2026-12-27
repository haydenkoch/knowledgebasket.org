import type { Actions, PageServerLoad } from './$types';
import { error, fail, redirect } from '@sveltejs/kit';
import {
	getListBySlug,
	getListByTitle,
	getListById,
	getListEventIds,
	getListEvents,
	getFinishedEventIds,
	addEventToList,
	removeEventFromList,
	updateList,
	deleteList,
	setListEventOrder
} from '$lib/server/event-lists';
import { getEventById, getEvents } from '$lib/server/events';
import { adminActions, adminLoad } from '$lib/server/access-control';

type ListEvent = Awaited<ReturnType<typeof getListEvents>>[number];

/** What is coming first, then events with no date, then finished ones, the most recent first. */
function byDate(a: ListEvent, b: ListEvent) {
	if (a.over !== b.over) return a.over ? 1 : -1;
	if (!a.startDate || !b.startDate) return Number(!a.startDate) - Number(!b.startDate);
	const gap = a.startDate.getTime() - b.startDate.getTime();
	return a.over ? -gap : gap;
}

export const load: PageServerLoad = adminLoad(async ({ params }) => {
	const [list, listEvents, published, finished] = await Promise.all([
		getListById(params.id),
		getListEvents(params.id),
		getEvents({ includeUnlisted: true }),
		getFinishedEventIds()
	]);
	if (!list) throw error(404, 'List not found');
	// Finished events come last, the most recent first.
	const over = new Set(finished);
	const choices = published.map(({ id, title, location, hostOrg, imageUrl, startDate }) => ({
		id,
		title,
		location,
		hostOrg,
		imageUrl,
		startDate,
		over: over.has(id)
	}));
	return {
		list,
		// Only the Featured list has an order visitors see. Calendars sort the others by date.
		listEvents: list.slug === 'featured' ? listEvents : listEvents.toSorted(byDate),
		publishedEvents: [
			...choices.filter((event) => !event.over),
			...choices.filter((event) => event.over).reverse()
		]
	};
});

const deleted = () => fail(404, { error: 'This list was deleted.' });
const changedElsewhere = () =>
	fail(409, { error: 'Someone else changed this list. Reload to see it as it is now.' });

export const actions: Actions = adminActions({
	addEvent: async ({ params, request }) => {
		const fd = await request.formData();
		const eventId = (fd.get('eventId') as string)?.trim();
		if (!eventId) return { success: false, error: 'Choose an event.' };
		const event = await getEventById(eventId);
		if (!event) return { success: false, error: 'That event is gone. Refresh and try again.' };
		if (!(await getListById(params.id))) return deleted();
		await addEventToList(params.id, eventId);
		return { success: true };
	},
	removeEvent: async ({ params, request }) => {
		const fd = await request.formData();
		const eventId = fd.get('eventId') as string;
		if (!eventId) return { success: false, error: 'Choose an event.' };
		if (!(await getListById(params.id))) return deleted();
		await removeEventFromList(params.id, eventId);
		return { success: true };
	},
	reorder: async ({ params, request }) => {
		const fd = await request.formData();
		const orderedIds = ((fd.get('orderedIds') as string | null) ?? '')
			.split(',')
			.map((value) => value.trim())
			.filter(Boolean);
		if (!(await getListById(params.id))) return deleted();
		if (orderedIds.length === 0) return { success: false, error: 'There is no order to save.' };
		// The order must name each event in the list exactly once. A repeat, an id
		// from elsewhere, or a page loaded before an event was added or removed
		// would otherwise drop events from the list.
		const current = await getListEventIds(params.id);
		if (
			orderedIds.length !== current.length ||
			new Set(orderedIds).size !== current.length ||
			!orderedIds.every((id) => current.includes(id))
		)
			return changedElsewhere();
		// A new order someone else saved meanwhile must not be lost without a word.
		const loaded = (fd.get('loadedIds')?.toString() ?? '').split(',').filter(Boolean);
		const stored = current.filter((id) => loaded.includes(id));
		if (loaded.filter((id) => current.includes(id)).some((id, i) => id !== stored[i]))
			return changedElsewhere();
		await setListEventOrder(params.id, orderedIds);
		return { success: true };
	},
	updateList: async ({ params, request }) => {
		const fd = await request.formData();
		const title = (fd.get('title') as string)?.trim();
		const slug = (fd.get('slug') as string)?.trim();
		if (!title) return { success: false, error: 'Give the list a name.' };
		const namesake = await getListByTitle(title);
		if (namesake && namesake.id !== params.id)
			return fail(409, { error: 'Another list has this name. Choose a different one.' });
		const other = slug && (await getListBySlug(slug));
		if (other && other.id !== params.id)
			return fail(409, { error: 'Another list uses that feed address. Choose a different one.' });
		if (!(await updateList(params.id, { title, slug: slug || undefined }))) return deleted();
		return { success: true };
	},
	deleteList: async ({ params }) => {
		await deleteList(params.id);
		throw redirect(303, '/admin/events?tab=lists');
	}
});
