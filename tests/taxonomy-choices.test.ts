import { expect, it, vi } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { getEventTypeTags } from '../src/lib/utils/format';

vi.mock('$lib/server/meilisearch', () => ({ removeDocument: vi.fn(), indexEvent: vi.fn() }));

function post(fields: Record<string, string>, id?: string) {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	return {
		request: new Request('http://localhost/admin', { method: 'POST', body }),
		params: { id },
		locals: {}
	} as never;
}

it.runIf(Boolean(process.env.DATABASE_URL))(
	'shares staff choices across all five submission forms and editors without replacing built-ins',
	async () => {
		const { db } = await import('../src/lib/server/db');
		const { taxonomyOptions, taxonomyTags } = await import('../src/lib/server/db/schema');
		const { actions } = await import('../src/routes/admin/settings/taxonomies/+page.server');
		const { listingChoices } = await import('../src/lib/server/taxonomy');
		const marker = crypto.randomUUID();
		const topic = 'topic-' + marker;
		const keys = [
			'region',
			'cost',
			'audience',
			'job_sector',
			'funding_type',
			'service_type',
			'toolbox_category'
		];
		const option = (key: string) => ({ value: key + marker, label: key + marker });
		const includes = (key: string) => expect.arrayContaining([option(key)]);
		try {
			await db.insert(taxonomyTags).values({ group: 'topic', slug: topic, label: topic });
			expect(
				await actions.createOption(post({ key: 'toolbox_category', value: 'a,b' + marker }))
			).toMatchObject({ status: 400 });
			expect(await actions.createTag(post({ label: marker }))).toMatchObject({ success: true });
			for (const key of keys) {
				expect(await actions.createOption(post({ key, value: key + marker }))).toMatchObject({
					success: true
				});
			}
			for (const route of [
				await import('../src/routes/events/submit/+page.server'),
				await import('../src/routes/admin/events/new/+page.server')
			]) {
				const result = await route.load({} as never);
				expect(result).toMatchObject({
					eventTypes: expect.arrayContaining(['Festival', marker]),
					regionOptions: includes('region'),
					audienceOptions: includes('audience'),
					costOptions: includes('cost')
				});
				expect(result).toMatchObject({ eventTypes: expect.not.arrayContaining([topic]) });
			}
			const sections = [
				[
					'jobs',
					'job_sector',
					await import('../src/routes/jobs/submit/+page.server'),
					await import('../src/routes/admin/jobs/new/+page.server')
				],
				[
					'funding',
					'funding_type',
					await import('../src/routes/funding/submit/+page.server'),
					await import('../src/routes/admin/funding/new/+page.server')
				],
				[
					'red-pages',
					'service_type',
					await import('../src/routes/red-pages/submit/+page.server'),
					await import('../src/routes/admin/red-pages/new/+page.server')
				],
				[
					'toolbox',
					'toolbox_category',
					await import('../src/routes/toolbox/submit/+page.server'),
					await import('../src/routes/admin/toolbox/new/+page.server')
				]
			] as const;
			for (const [section, key, submission, editor] of sections) {
				const { choices } = await submission.load();
				expect(choices.classifications).toContainEqual(option(key));
				expect(choices.classifications[0].value).toBe('');
				expect(choices.regions).toEqual(section === 'toolbox' ? [] : includes('region'));
				expect(await editor.load({} as never)).toMatchObject({ choices });
				const saved = listingChoices(section, [], {
					primary: key + marker,
					additional: [key + marker, 'Old choice']
				});
				expect(saved.classifications.filter((o) => o.value === key + marker)).toEqual([
					option(key)
				]);
				expect(saved.classifications).toContainEqual({ value: 'Old choice', label: 'Old choice' });
				expect(listingChoices(section, []).classifications).not.toContainEqual(option(key));
			}
		} finally {
			await db
				.delete(taxonomyOptions)
				.where(
					inArray(taxonomyOptions.value, [...keys.map((key) => key + marker), 'a,b' + marker])
				);
			await db.delete(taxonomyTags).where(inArray(taxonomyTags.label, [marker, topic]));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'keeps imported event types until staff change the type that browse uses',
	async () => {
		const { db } = await import('../src/lib/server/db');
		const { events } = await import('../src/lib/server/db/schema');
		const { actions } = await import('../src/routes/admin/events/[id]/+page.server');
		const { getEventById } = await import('../src/lib/server/events');
		const title = crypto.randomUUID();
		const [{ id }] = await db
			.insert(events)
			.values({
				title,
				slug: title,
				status: 'draft',
				type: 'Festival',
				types: ['Festival', 'Performance']
			})
			.returning({ id: events.id });
		try {
			for (const type of ['Festival', 'Gathering', '']) {
				expect(await actions.update(post({ title, status: 'draft', type }, id))).toMatchObject({
					success: true
				});
				const event = await getEventById(id);
				expect(getEventTypeTags(event!)).toEqual(
					type === 'Festival' ? ['Festival', 'Performance'] : type ? [type] : []
				);
			}
		} finally {
			await db.delete(events).where(eq(events.id, id));
		}
	}
);
