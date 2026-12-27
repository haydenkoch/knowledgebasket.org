import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
	getHomepageDraftConfig,
	getHomepageLiveConfig,
	getHomepagePublishMeta,
	publishHomepageDraftConfig,
	resetHomepageDraftConfig,
	saveHomepageDraftConfig,
	resolveFeaturedItems,
	fetchHomepageSectionPreview
} = vi.hoisted(() => ({
	getHomepageDraftConfig: vi.fn(),
	getHomepageLiveConfig: vi.fn(),
	getHomepagePublishMeta: vi.fn(),
	publishHomepageDraftConfig: vi.fn(),
	resetHomepageDraftConfig: vi.fn(),
	saveHomepageDraftConfig: vi.fn(),
	resolveFeaturedItems: vi.fn(),
	fetchHomepageSectionPreview: vi.fn()
}));

vi.mock('../src/lib/server/homepage', async () => {
	const actual = await vi.importActual<typeof import('../src/lib/server/homepage')>(
		'../src/lib/server/homepage'
	);

	return {
		...actual,
		getHomepageDraftConfig,
		getHomepageLiveConfig,
		getHomepagePublishMeta,
		publishHomepageDraftConfig,
		resetHomepageDraftConfig,
		saveHomepageDraftConfig,
		resolveFeaturedItems,
		fetchHomepageSectionPreview
	};
});

import { actions, load } from '../src/routes/admin/settings/homepage/+page.server';

function makeRequest(formData: FormData): Request {
	return new Request('http://localhost/admin/settings/homepage', {
		method: 'POST',
		body: formData
	});
}

describe('homepage settings actions', () => {
	beforeEach(() => {
		getHomepageDraftConfig.mockReset();
		getHomepageLiveConfig.mockReset();
		getHomepagePublishMeta.mockReset();
		publishHomepageDraftConfig.mockReset();
		resetHomepageDraftConfig.mockReset();
		saveHomepageDraftConfig.mockReset().mockResolvedValue(true);
		fetchHomepageSectionPreview.mockReset();
	});

	it('names unavailable picks in the saved draft, including those in columns', async () => {
		const open = { coil: 'jobs', itemId: 'one', title: 'Coordinator' };
		const closed = { coil: 'jobs', itemId: 'two', title: 'Expired fellowship' };
		getHomepageDraftConfig.mockResolvedValue({
			sections: [{ source: 'container', children: [{ source: 'featured', items: [open, closed] }] }]
		});
		resolveFeaturedItems.mockResolvedValueOnce([{ coil: 'jobs', id: 'one' }]);
		expect(
			await load({
				url: new URL('http://localhost/admin/settings/homepage'),
				locals: { user: { id: 'admin-1', role: 'admin' } }
			} as never)
		).toMatchObject({ unavailablePicks: ['Expired fellowship'] });
		expect(resolveFeaturedItems).toHaveBeenCalledWith([open, closed]);
	});

	it('counts a pick as a change, but not an empty list of picks', async () => {
		const pick = { coil: 'jobs', itemId: 'one', title: 'Coordinator' };
		const saved = (items?: unknown[]) => ({ sections: [{ source: 'featured', items }] });
		resolveFeaturedItems.mockResolvedValue([]);
		getHomepageLiveConfig.mockResolvedValue(saved());
		const open = () =>
			load({
				url: new URL('http://localhost/admin/settings/homepage'),
				locals: { user: { id: 'admin-1', role: 'admin' } }
			} as never);
		getHomepageDraftConfig.mockResolvedValue(saved([]));
		expect(await open()).toMatchObject({ hasChanges: false });
		getHomepageDraftConfig.mockResolvedValue(saved([pick]));
		expect(await open()).toMatchObject({ hasChanges: true });
	});

	it('refuses picture links that are neither a web address nor a page here, also in columns', async () => {
		getHomepageDraftConfig.mockImplementation(async () => ({ featured: [], sections: [] }));
		const save = (picture: Record<string, unknown>) => {
			const form = new FormData();
			form.set('loadedSections', '[]');
			form.set(
				'sectionsPayload',
				JSON.stringify([
					{
						source: 'container',
						children: [{ source: 'image', heading: 'Poster', imageUrl: '/a.webp', ...picture }]
					}
				])
			);
			return actions.saveSections({
				request: makeRequest(form),
				locals: { user: { id: 'admin-1', role: 'admin' } }
			} as never);
		};
		for (const bad of [
			'javascript:alert(1)',
			' JavaScript:alert(1)',
			'data:text/html,hi',
			'www.example.com',
			'//example.com',
			'/\\example.com',
			'/\t/example.com',
			'https://'
		]) {
			expect(await save({ imageHref: bad }), bad).toMatchObject({ status: 400 });
			expect(await save({ imageUrl: bad }), bad).toMatchObject({ status: 400 });
		}
		expect(saveHomepageDraftConfig).not.toHaveBeenCalled();
		for (const good of ['', '/', '/events', 'https://example.com/a b', undefined])
			expect(await save({ imageHref: good }), good).toEqual({ success: true });
	});

	it('publishes the posted sections payload before copying draft to live', async () => {
		const draft = {
			featured: [],
			sections: [
				{
					id: 'existing',
					source: 'events',
					visible: true,
					limit: 3,
					sortBy: 'date',
					sortDir: 'asc',
					futureOnly: true,
					heading: 'Upcoming Events',
					layoutPreset: 'auto'
				}
			]
		};
		getHomepageDraftConfig.mockResolvedValue(draft);
		publishHomepageDraftConfig.mockResolvedValue(true);

		const form = new FormData();
		form.set('loadedSections', JSON.stringify(draft.sections));
		form.set(
			'sectionsPayload',
			JSON.stringify([
				{
					id: 'container-1',
					source: 'container',
					visible: true,
					heading: '',
					columns: 2,
					children: [
						{
							id: 'child-1',
							source: 'events',
							visible: true,
							limit: 4,
							sortBy: 'date',
							sortDir: 'asc',
							futureOnly: true,
							heading: 'Upcoming Events',
							layoutPreset: 'cards'
						}
					]
				}
			])
		);

		const result = await actions.publishDraft({
			request: makeRequest(form),
			locals: { user: { id: 'admin-1', role: 'admin' } }
		} as never);

		expect(result).toEqual(expect.objectContaining({ success: true }));
		expect(publishHomepageDraftConfig).toHaveBeenCalledOnce();
		expect(publishHomepageDraftConfig).toHaveBeenCalledWith(
			expect.objectContaining({
				sections: [
					expect.objectContaining({
						id: 'container-1',
						source: 'container',
						columns: 2,
						children: [
							expect.objectContaining({
								id: 'child-1',
								source: 'events',
								limit: 4,
								sortBy: 'date',
								sortDir: 'asc',
								futureOnly: true,
								layoutPreset: 'cards'
							})
						]
					})
				]
			}),
			form.get('loadedSections'),
			'admin-1'
		);
	});

	it('keeps a draft another person saved after this page was opened', async () => {
		getHomepageDraftConfig.mockResolvedValue({ sections: [{ id: 'theirs', source: 'events' }] });
		resetHomepageDraftConfig.mockResolvedValue(false);
		const form = new FormData();
		form.set('loadedSections', JSON.stringify([{ id: 'before', source: 'events' }]));
		form.set('sectionsPayload', JSON.stringify([{ id: 'mine', source: 'events' }]));
		for (const action of ['saveSections', 'publishDraft', 'resetDraft'])
			expect(
				await actions[action]({
					request: makeRequest(form),
					locals: { user: { id: 'admin-1', role: 'admin' } }
				} as never)
			).toMatchObject({
				status: 409,
				data: { error: expect.stringContaining('saved somewhere else') }
			});
		expect(saveHomepageDraftConfig).not.toHaveBeenCalled();
		expect(publishHomepageDraftConfig).not.toHaveBeenCalled();
	});

	it('still publishes the saved draft when no sections payload is posted', async () => {
		getHomepageDraftConfig.mockResolvedValue({ sections: [] });
		const form = new FormData();
		form.set('loadedSections', '[]');
		publishHomepageDraftConfig.mockResolvedValue(true);

		const result = await actions.publishDraft({
			request: makeRequest(form),
			locals: { user: { id: 'admin-2', role: 'admin' } }
		} as never);

		expect(result).toEqual(expect.objectContaining({ success: true }));
		expect(publishHomepageDraftConfig).toHaveBeenCalledWith({ sections: [] }, '[]', 'admin-2');
	});

	it('does not publish when another person saves the draft at the same moment', async () => {
		getHomepageDraftConfig.mockResolvedValue({ sections: [] });
		publishHomepageDraftConfig.mockResolvedValue(false);
		const form = new FormData();
		form.set('loadedSections', '[]');
		expect(
			await actions.publishDraft({
				request: makeRequest(form),
				locals: { user: { id: 'admin-1', role: 'admin' } }
			} as never)
		).toMatchObject({ status: 409 });
	});
});
