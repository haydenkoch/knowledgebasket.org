// Pure parts of scripts/normalize-legacy-public-assets.ts: which columns hold uploaded-file URLs,
// the guarded UPDATE statements, and the plan for reverting a saved change list.

import {
	rewriteLegacyLocalObjectStorageUrl,
	type LegacyObjectStorageRewriteOptions
} from '../../src/lib/config/public-assets-core';
import { embeddedStoredLinks, quotedAttribute } from './bucket-copy-plan.mjs';

/** `text` holds one URL, `jsonb` URLs in JSON, `rich` rich text with links inside it. */
export type FieldKind = 'text' | 'jsonb' | 'rich';

export type FieldConfig = {
	column: string;
	kind: FieldKind;
};

export type TableConfig = {
	table: string;
	fields: FieldConfig[];
	touchUpdatedAt?: boolean;
};

const DESCRIPTION: FieldConfig = { column: 'description', kind: 'rich' };

/**
 * Every column the app writes uploaded-file URLs to, and the rich text where editors paste
 * links to them: the same columns the bucket copy reads, and every field the read rule in
 * scripts/lib/media-policy.mjs publishes from (tests/stored-file-columns.test.ts checks both).
 * `record_images.image_url` and `record_links.url` are left out: only imports write them, with
 * URLs taken from the source.
 */
export const REWRITE_TABLES: TableConfig[] = [
	{
		table: 'events',
		fields: [
			{ column: 'image_url', kind: 'text' },
			{ column: 'image_urls', kind: 'jsonb' },
			DESCRIPTION
		],
		touchUpdatedAt: true
	},
	{
		table: 'funding',
		fields: [
			{ column: 'image_url', kind: 'text' },
			{ column: 'image_urls', kind: 'jsonb' },
			DESCRIPTION
		],
		touchUpdatedAt: true
	},
	{
		table: 'jobs',
		fields: [
			{ column: 'image_url', kind: 'text' },
			{ column: 'image_urls', kind: 'jsonb' },
			DESCRIPTION,
			{ column: 'qualifications', kind: 'rich' },
			{ column: 'application_instructions', kind: 'rich' },
			{ column: 'benefits', kind: 'rich' }
		],
		touchUpdatedAt: true
	},
	{
		table: 'toolbox_resources',
		fields: [
			{ column: 'image_url', kind: 'text' },
			{ column: 'image_urls', kind: 'jsonb' },
			{ column: 'file_url', kind: 'text' },
			{ column: 'body', kind: 'rich' },
			DESCRIPTION
		],
		touchUpdatedAt: true
	},
	{
		table: 'red_pages_businesses',
		fields: [
			{ column: 'logo_url', kind: 'text' },
			{ column: 'image_url', kind: 'text' },
			{ column: 'image_urls', kind: 'jsonb' },
			DESCRIPTION
		],
		touchUpdatedAt: true
	},
	{
		table: 'organizations',
		fields: [{ column: 'logo_url', kind: 'text' }, DESCRIPTION],
		touchUpdatedAt: true
	},
	{
		table: 'venues',
		fields: [{ column: 'image_url', kind: 'text' }, DESCRIPTION],
		touchUpdatedAt: true
	},
	// Avatars. A storage move is not a profile edit, so `updated_at` stays as it is.
	{
		table: 'user',
		fields: [{ column: 'image', kind: 'text' }]
	}
];

/** `site_settings` keys whose value is a JSON string. */
export const JSON_SETTING_KEYS = ['homepage_config', 'homepage_config_draft'];
/** `site_settings` keys whose value is a plain URL string. */
export const URL_SETTING_KEYS = ['brand_logo_url', 'brand_favicon_url'];

export const SETTINGS_TABLE = 'site_settings';

export type ChangeRecord = {
	table: string;
	id: unknown;
	column: string;
	before: unknown;
	after: unknown;
};

export type ColumnUpdate = FieldConfig & { before: unknown; after: unknown };

export type Statement = { text: string; params: unknown[] };

function quoteIdent(name: string): string {
	if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unexpected identifier ${name}`);
	return `"${name}"`;
}

function param(kind: FieldKind, value: unknown): unknown {
	if (kind !== 'jsonb' || value === null || value === undefined) return value ?? null;
	return JSON.stringify(value);
}

/**
 * Rewrites each stored-file link on a legacy or local storage host inside rich text, the way a
 * whole-value URL is rewritten; other links and the surrounding text stay as they are. Links are
 * found with `embeddedStoredLinks`, the same scan the bucket copy reads them with.
 */
export function rewriteEmbeddedLegacyUrls(
	value: unknown,
	options: LegacyObjectStorageRewriteOptions
): { value: unknown; changes: number } {
	if (typeof value !== 'string') return { value, changes: 0 };
	let changes = 0;
	let next = '';
	let from = 0;
	for (const { link, index, length, attribute } of embeddedStoredLinks(value)) {
		const rewritten = rewriteLegacyLocalObjectStorageUrl(link, options);
		if (!rewritten || rewritten === link) continue;
		next += value.slice(from, index) + (attribute ? quotedAttribute(rewritten) : rewritten);
		from = index + length;
		changes += 1;
	}
	return { value: changes ? next + value.slice(from) : value, changes };
}

export type JournalStatus = 'dry-run' | 'planned' | 'applied';

/**
 * Applies the planned steps only after `saveJournal` has stored all of them as `planned`, so an
 * interrupted run always leaves a file that can revert whatever it wrote (a revert skips the
 * entries that were never applied). Then saves the applied and skipped changes.
 */
export async function applyWithJournal<Step extends { changes: ChangeRecord[] }>(
	steps: Step[],
	saveJournal: (
		status: JournalStatus,
		changes: ChangeRecord[],
		skipped?: ChangeRecord[]
	) => Promise<void>,
	apply: (step: Step) => Promise<boolean>
): Promise<{ applied: Step[]; skipped: Step[] }> {
	await saveJournal(
		'planned',
		steps.flatMap((step) => step.changes)
	);
	const applied: Step[] = [];
	const skipped: Step[] = [];
	for (const step of steps) ((await apply(step)) ? applied : skipped).push(step);
	await saveJournal(
		'applied',
		applied.flatMap((step) => step.changes),
		skipped.flatMap((step) => step.changes)
	);
	return { applied, skipped };
}

/**
 * An UPDATE that writes only if every changed column still holds exactly the value read
 * (jsonb compared as jsonb), so an edit made while the script runs is never overwritten.
 */
export function buildGuardedUpdate(
	config: TableConfig,
	id: unknown,
	updates: ColumnUpdate[]
): Statement {
	if (!updates.length) throw new Error('No columns to update');
	const params: unknown[] = [];
	const placeholder = (kind: FieldKind, value: unknown) => {
		params.push(param(kind, value));
		// Sent as text and cast: postgres.js would JSON-encode a string bound straight to jsonb
		// a second time, storing a JSON string instead of the array.
		return kind === 'jsonb' ? `$${params.length}::text::jsonb` : `$${params.length}`;
	};

	const sets = updates.map(
		(update) => `${quoteIdent(update.column)} = ${placeholder(update.kind, update.after)}`
	);
	if (config.touchUpdatedAt) sets.push('"updated_at" = now()');
	const guards = [`"id" = ${placeholder('text', id)}`].concat(
		updates.map(
			(update) =>
				`${quoteIdent(update.column)} is not distinct from ${placeholder(update.kind, update.before)}`
		)
	);
	return {
		text: `update ${quoteIdent(config.table)} set ${sets.join(', ')} where ${guards.join(' and ')}`,
		params
	};
}

/** The same guard for one `site_settings` value. */
export function buildGuardedSettingUpdate(key: string, before: string, after: string): Statement {
	return {
		text: `update "site_settings" set "value" = $1 where "key" = $2 and "value" = $3`,
		params: [after, key, before]
	};
}

export type RevertStep = { change: ChangeRecord; statement: Statement };

/**
 * Turns a file written by `--save-changes` into guarded updates that set `before` back only
 * where the column still holds `after`. Rejects entries naming a table or column outside the
 * rewrite list, so a hand-edited file cannot write anywhere else.
 */
export function planRevert(saved: unknown): RevertStep[] {
	const changes = Array.isArray(saved)
		? saved
		: saved && typeof saved === 'object' && Array.isArray((saved as { changes?: unknown }).changes)
			? (saved as { changes: unknown[] }).changes
			: null;
	if (!changes) throw new Error('Expected a saved change list ({ "changes": [...] }).');

	return changes.map((entry, index) => {
		const change = entry as ChangeRecord;
		const where = `Change ${index + 1}`;
		if (!change || typeof change !== 'object') throw new Error(`${where} is not an object.`);
		if (change.id === undefined || change.id === null) throw new Error(`${where} has no id.`);

		if (change.table === SETTINGS_TABLE) {
			const key = String(change.id);
			if (change.column !== 'value' || ![...JSON_SETTING_KEYS, ...URL_SETTING_KEYS].includes(key)) {
				throw new Error(`${where} names an unknown setting ${key}.`);
			}
			if (typeof change.before !== 'string' || typeof change.after !== 'string') {
				throw new Error(`${where} needs string before and after values.`);
			}
			return {
				change,
				statement: buildGuardedSettingUpdate(key, change.after, change.before)
			};
		}

		const config = REWRITE_TABLES.find((table) => table.table === change.table);
		const field = config?.fields.find((candidate) => candidate.column === change.column);
		if (!config || !field) {
			throw new Error(`${where} names an unknown column ${change.table}.${change.column}.`);
		}
		return {
			change,
			statement: buildGuardedUpdate(config, change.id, [
				{ ...field, before: change.after, after: change.before }
			])
		};
	});
}
