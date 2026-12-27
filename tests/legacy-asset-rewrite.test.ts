import { describe, expect, it, vi } from 'vitest';
import {
	applyWithJournal,
	buildGuardedSettingUpdate,
	buildGuardedUpdate,
	planRevert,
	REWRITE_TABLES,
	rewriteEmbeddedLegacyUrls,
	URL_SETTING_KEYS
} from '../scripts/lib/legacy-asset-rewrite';

const table = (name: string) => REWRITE_TABLES.find((config) => config.table === name)!;

describe('legacy asset rewrite', () => {
	it('covers toolbox files, avatars and brand settings', () => {
		expect(table('toolbox_resources').fields.map((field) => field.column)).toContain('file_url');
		expect(table('user')).toEqual({ table: 'user', fields: [{ column: 'image', kind: 'text' }] });
		expect(URL_SETTING_KEYS).toEqual(['brand_logo_url', 'brand_favicon_url']);
	});

	it('updates only while every changed column still holds the value read', () => {
		const statement = buildGuardedUpdate(table('events'), 'e1', [
			{ column: 'image_url', kind: 'text', before: 'http://old/a.png', after: 'https://new/a.png' },
			{
				column: 'image_urls',
				kind: 'jsonb',
				before: ['http://old/b.png'],
				after: ['https://new/b.png']
			}
		]);
		expect(statement.text).toBe(
			'update "events" set "image_url" = $1, "image_urls" = $2::text::jsonb, "updated_at" = now() where "id" = $3 and "image_url" is not distinct from $4 and "image_urls" is not distinct from $5::text::jsonb'
		);
		expect(statement.params).toEqual([
			'https://new/a.png',
			'["https://new/b.png"]',
			'e1',
			'http://old/a.png',
			'["http://old/b.png"]'
		]);
	});

	it('quotes the user table and leaves its updated_at alone', () => {
		const statement = buildGuardedUpdate(table('user'), 'u1', [
			{ column: 'image', kind: 'text', before: 'http://old/a.png', after: 'https://new/a.png' }
		]);
		expect(statement.text).toBe(
			'update "user" set "image" = $1 where "id" = $2 and "image" is not distinct from $3'
		);
	});

	it('guards settings on the exact stored string', () => {
		expect(buildGuardedSettingUpdate('brand_logo_url', 'old', 'new')).toEqual({
			text: 'update "site_settings" set "value" = $1 where "key" = $2 and "value" = $3',
			params: ['new', 'brand_logo_url', 'old']
		});
	});

	it('plans a revert that sets before back only where the column still holds after', () => {
		const [rowStep, settingStep] = planRevert({
			changes: [
				{
					table: 'user',
					id: 'u1',
					column: 'image',
					before: 'http://old/a',
					after: 'https://new/a'
				},
				{ table: 'site_settings', id: 'brand_logo_url', column: 'value', before: 'o', after: 'n' }
			]
		});
		expect(rowStep.statement.params).toEqual(['http://old/a', 'u1', 'https://new/a']);
		expect(settingStep.statement.params).toEqual(['o', 'brand_logo_url', 'n']);
	});

	it('refuses saved entries outside the rewrite list', () => {
		expect(() =>
			planRevert({
				changes: [{ table: 'user', id: 'u1', column: 'email', before: 'a', after: 'b' }]
			})
		).toThrow(/unknown column/);
		expect(() =>
			planRevert([
				{ table: 'site_settings', id: 'smtp_password', column: 'value', before: 'a', after: 'b' }
			])
		).toThrow(/unknown setting/);
		expect(() => planRevert({ nope: true })).toThrow(/saved change list/);
	});

	// Review 2, P2-6: links inside a Toolbox body were found by the copy but never rewritten.
	it('rewrites legacy links inside rich text and leaves other links alone', () => {
		expect(table('toolbox_resources').fields).toEqual(
			expect.arrayContaining([
				{ column: 'body', kind: 'rich' },
				{ column: 'description', kind: 'rich' }
			])
		);
		const options = {
			baseUrl: 'https://assets.example.org/uploads',
			legacyHosts: ['old-bucket.example.com']
		};
		const body =
			'<p>See <a href="https://old-bucket.example.com/kb-uploads/toolbox/guide.pdf">the guide</a>, ' +
			'![map](https://old-bucket.example.com/uploads/toolbox/map.png) and https://elsewhere.example/uploads/x.png.</p>';
		expect(rewriteEmbeddedLegacyUrls(body, options)).toEqual({
			value:
				'<p>See <a href="https://assets.example.org/uploads/toolbox/guide.pdf">the guide</a>, ' +
				'![map](https://assets.example.org/uploads/toolbox/map.png) and https://elsewhere.example/uploads/x.png.</p>',
			changes: 2
		});
		// Review 3, P2-6: absolute `/resources/` links kept the old host under an `/uploads` base.
		expect(
			rewriteEmbeddedLegacyUrls(
				'<a href="https://old-bucket.example.com/resources/guides/plan%20v2.pdf">plan</a>',
				options
			)
		).toEqual({
			value: '<a href="https://assets.example.org/uploads/resources/guides/plan%20v2.pdf">plan</a>',
			changes: 1
		});
		expect(rewriteEmbeddedLegacyUrls('no links', options)).toEqual({
			value: 'no links',
			changes: 0
		});
		expect(rewriteEmbeddedLegacyUrls(null, options)).toEqual({ value: null, changes: 0 });
	});

	// Review 2, P2-6: the change file was saved only at the end, after the writes.
	it('saves the whole plan before the first write and writes nothing if it cannot', async () => {
		const change = { table: 'events', id: 'e1', column: 'image_url', before: 'a', after: 'b' };
		const steps = [{ changes: [change] }, { changes: [{ ...change, id: 'e2' }] }];
		const order: string[] = [];
		const apply = vi.fn(async (step: (typeof steps)[number]) => {
			order.push(`apply ${step.changes[0].id}`);
			return step.changes[0].id === 'e1';
		});
		const result = await applyWithJournal(
			steps,
			async (status, changes, skipped = []) => {
				order.push(`${status} ${changes.length}/${skipped.length}`);
			},
			apply
		);
		expect(order).toEqual(['planned 2/0', 'apply e1', 'apply e2', 'applied 1/1']);
		expect(result.applied).toEqual([steps[0]]);

		apply.mockClear();
		await expect(
			applyWithJournal(
				steps,
				async () => {
					throw new Error('disk full');
				},
				apply
			)
		).rejects.toThrow('disk full');
		expect(apply).not.toHaveBeenCalled();
	});
});
