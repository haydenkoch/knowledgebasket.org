import type { PageServerLoad, Actions } from './$types';
import { fail, redirect } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { createEvent } from '$lib/server/events';
import { ingestion, INGESTION_UNAVAILABLE } from '$lib/server/ingestion/client';
import type { EventItem } from '$lib/data/kb';
import { adminActions, adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async () => {
	if (env.ALLOW_LEGACY_EVENT_IMPORT !== 'true') redirect(303, '/admin/sources');
	return {};
});

const OFF = 'Calendar import is off. Add this calendar as a source instead.';
const MAX_FILE_BYTES = 5 * 1024 * 1024;

export const actions: Actions = adminActions({
	preview: async ({ request }) => {
		if (env.ALLOW_LEGACY_EVENT_IMPORT !== 'true') return fail(403, { error: OFF });

		const fd = await request.formData();
		const file = fd.get('file');
		const url = String(fd.get('url') ?? '').trim();
		let text = '';
		if (file instanceof File && file.size) {
			if (file.size > MAX_FILE_BYTES)
				return fail(400, { error: 'That file is too big. Choose one under 5 MB.' });
			text = await file.text();
			if (!text.includes('BEGIN:VCALENDAR'))
				return fail(400, {
					error: 'That is not a calendar file. Choose one that ends in .ics.'
				});
		} else if (!url) return fail(400, { error: 'Add a calendar address or choose a file.' });

		try {
			const service = ingestion();
			const events = await (text ? service.readCalendar(text) : service.previewCalendar(url));
			return { events, url, from: text ? (file as File).name : url };
		} catch (e) {
			console.warn('[import] Could not read the calendar:', e);
			return fail(400, {
				url,
				error:
					e instanceof Error && e.message === INGESTION_UNAVAILABLE
						? 'Calendar import is paused right now. Try again later.'
						: text
							? 'That file could not be read just now. Try again in a few minutes. If it still fails, export the calendar again.'
							: 'Could not read a calendar there. Check the address, or save the calendar as a file and choose that.'
			});
		}
	},
	import: async ({ request, locals }) => {
		if (env.ALLOW_LEGACY_EVENT_IMPORT !== 'true') {
			return fail(403, { error: OFF });
		}

		const fd = await request.formData();
		const eventsJson = fd.get('events') as string;
		if (!eventsJson) return fail(400, { error: 'Those events are gone. Open the calendar again.' });

		let events: EventItem[];
		try {
			events = JSON.parse(eventsJson);
		} catch {
			return fail(400, { error: 'Those events could not be read. Open the calendar again.' });
		}

		const selected = fd.getAll('selected') as string[];
		const toImport = events.filter((_, i) => selected.includes(String(i)));

		if (!toImport.length) return fail(400, { error: 'Choose at least one event to import.' });

		let imported = 0;
		const missed: string[] = [];
		for (const e of toImport) {
			try {
				await createEvent({
					title: e.title,
					description: e.description,
					location: e.location,
					startDate: e.startDate,
					endDate: e.endDate,
					eventUrl: e.eventUrl,
					hostOrg: e.hostOrg,
					submittedById: locals.user?.id,
					status: 'pending',
					source: 'ical-import'
				});
				imported++;
			} catch (err) {
				missed.push(e.title);
				console.warn('[import] Failed to import event:', e.title, err);
			}
		}

		return { success: true, imported, missed };
	}
});
