import type { Actions, PageServerLoad } from './$types';
import { fail, redirect } from '@sveltejs/kit';
import { listSources, sourceFormError } from '$lib/server/admin-source-pages';
import { createSource } from '$lib/server/sources';
import { readerFor } from '$lib/admin/source-state';
import { adminActions, adminLoad } from '$lib/server/access-control';

const pageSize = 25;

export const load: PageServerLoad = adminLoad(async ({ url }) => {
	const text = (name: string) => url.searchParams.get(name) ?? '';
	const filters = {
		state: text('state'),
		coil: text('coil'),
		reviewRequired: text('reviewRequired') === 'true',
		quarantined: text('quarantined') === 'true',
		// Older links use these three.
		status: text('status'),
		healthStatus: text('healthStatus'),
		enabled: text('enabled')
	};
	const search = text('search').trim();
	const matching = await listSources({
		...filters,
		quarantined: filters.quarantined || undefined,
		search
	});

	const states = new Map<string, { key: string; label: string; count: number }>();
	for (const { state } of matching) {
		const entry = states.get(state.key) ?? { key: state.key, label: state.label, count: 0 };
		entry.count += 1;
		states.set(state.key, entry);
	}
	const rows = filters.state
		? matching.filter(({ state }) => state.key === filters.state)
		: matching;
	const last = Math.max(1, Math.ceil(rows.length / pageSize));
	const page = Math.min(last, Math.max(1, parseInt(text('page'), 10) || 1));

	return {
		sources: rows.slice((page - 1) * pageSize, page * pageSize),
		total: rows.length,
		matching: matching.length,
		states: [...states.values()],
		filters,
		search,
		page,
		pageSize
	};
});

export const actions: Actions = adminActions({
	createSource: async ({ request }) => {
		const fd = await request.formData();
		const name = (fd.get('name') as string)?.trim();
		const sourceUrl = (fd.get('sourceUrl') as string)?.trim();

		if (!name) return fail(400, { error: 'Name is required' });
		if (!sourceUrl) return fail(400, { error: 'Website is required' });
		if (!fd.has('coils')) return fail(400, { error: 'Tick what this source brings in.' });
		if (!fd.get('ingestionMethod')) return fail(400, { error: 'Choose how it is checked.' });
		let id: string;

		try {
			const { source } = await createSource({
				name,
				description: ((fd.get('description') as string) || '').trim() || null,
				sourceUrl,
				homepageUrl: ((fd.get('homepageUrl') as string) || '').trim() || null,
				coils: fd.getAll('coils') as string[] as Array<
					'events' | 'funding' | 'jobs' | 'red_pages' | 'toolbox'
				>,
				ingestionMethod: fd.get('ingestionMethod') as
					| 'manual_only'
					| 'manual_with_reminder'
					| 'rss_import'
					| 'ical_import'
					| 'api_import'
					| 'html_scrape'
					| 'directory_sync'
					| 'document_extraction'
					| 'newsletter_triage'
					| 'hybrid',
				adapterType: readerFor[String(fd.get('ingestionMethod'))] ?? null,
				sourceCategory: ((fd.get('sourceCategory') as string) || null) as
					| null
					| 'government_federal'
					| 'government_state'
					| 'government_tribal'
					| 'nonprofit'
					| 'foundation'
					| 'aggregator'
					| 'news_media'
					| 'academic'
					| 'professional_association'
					| 'private_business'
					| 'community',
				enabled: fd.has('enabled'),
				reviewRequired: !fd.has('autoApprove'),
				autoApprove: fd.has('autoApprove')
			});
			id = source.id;
		} catch (err) {
			return fail(400, { error: sourceFormError(err) });
		}
		redirect(303, '/admin/sources/' + id);
	}
});
