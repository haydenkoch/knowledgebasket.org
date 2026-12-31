import { isDeepStrictEqual } from 'node:util';
import { asc, eq } from 'drizzle-orm';
import { sources } from '../db/schema/sources';
import { seedSourceRows, type SeedSource } from './seed-sources';
import { computeNextCheckAt } from './status';

type SourceRow = typeof sources.$inferSelect;
type SyncDatabase = Pick<(typeof import('../db'))['db'], 'select' | 'update'>;

/**
 * The only settings a sync may change: how a source is read. A new cadence also
 * moves `nextCheckAt`, as it does when staff change it in the admin.
 *
 * `lastContentHash` stays. It only labels a run "content changed"; every fetch
 * is parsed and every item compared, so an old hash cannot hide new results.
 */
export const SYNCED_FIELDS = [
	'ingestionMethod',
	'adapterType',
	'adapterConfig',
	'sourceUrl',
	'fetchUrl',
	'fetchCadence',
	'stewardNotes'
] as const;

type SyncedField = (typeof SYNCED_FIELDS)[number];
type Settings = Pick<SourceRow, SyncedField>;

export type SettingChange = { field: string; from: string; to: string };

export type SeedSyncEntry = {
	slug: string;
	enabled: boolean;
	/** The seed says staff add this source by hand, and the database does not yet. */
	becomesManual: boolean;
	changes: SettingChange[];
};

export type SeedSyncReport = {
	updates: SeedSyncEntry[];
	/** Skipped: `fields` hold values that no version of the seed file ever had. */
	handEdited: Array<SeedSyncEntry & { fields: SyncedField[] }>;
	/** Skipped: another active source already uses the new URL. */
	conflicts: Array<SeedSyncEntry & { heldBy: string }>;
	/** Skipped: deprecated or disabled. */
	retired: string[];
	unchanged: string[];
	notInDatabase: string[];
	notInSeed: string[];
};

type Candidate = { row: SourceRow; target: Settings; entry: SeedSyncEntry };

const isRetired = (row: SourceRow) => row.status === 'deprecated' || row.status === 'disabled';

function settingsOf(entry: SeedSource): Array<Settings & { slug: string }> {
	return seedSourceRows([entry]).map((row) => ({
		slug: row.slug,
		ingestionMethod: row.ingestionMethod!,
		adapterType: row.adapterType ?? null,
		adapterConfig: row.adapterConfig,
		sourceUrl: row.sourceUrl,
		fetchUrl: row.fetchUrl ?? null,
		fetchCadence: row.fetchCadence!,
		stewardNotes: row.stewardNotes ?? null
	}));
}

/**
 * Compare seeded sources with the seed file and, with `apply`, bring them up to
 * it. Call inside a transaction.
 *
 * Nothing in the database records who changed a source, and every import moves
 * `updated_at`. So the seed file's own history is the evidence: a source is
 * updated only when each synced field holds a value from this seed file or an
 * earlier version of it (`history`). Any other value is taken as a hand edit and
 * the whole source is left alone.
 */
export async function syncSeedSources(
	database: SyncDatabase,
	seed: SeedSource[],
	history: SeedSource[],
	{ apply = false }: { apply?: boolean } = {}
): Promise<SeedSyncReport> {
	const query = database.select().from(sources).orderBy(asc(sources.slug));
	const rows = await (apply ? query.for('update') : query);

	const targets = new Map<string, Settings>();
	// The first entry wins on a shared slug, as it does when seeding.
	for (const { slug, ...settings } of seed.flatMap(settingsOf))
		if (!targets.has(slug)) targets.set(slug, settings);
	const earlier = Map.groupBy(history.flatMap(settingsOf), (settings) => settings.slug);

	const stored = new Set(rows.map((row) => row.slug));
	const report: SeedSyncReport = {
		updates: [],
		handEdited: [],
		conflicts: [],
		retired: [],
		unchanged: [],
		notInDatabase: [...targets.keys()].filter((slug) => !stored.has(slug)),
		notInSeed: rows.filter((row) => !targets.has(row.slug)).map((row) => row.slug)
	};

	let pending: Candidate[] = [];
	for (const row of rows) {
		const target = targets.get(row.slug);
		if (!target) continue;
		if (isRetired(row)) {
			report.retired.push(row.slug);
			continue;
		}
		const differing = SYNCED_FIELDS.filter(
			(field) => !isDeepStrictEqual(row[field], target[field])
		);
		if (differing.length === 0) {
			report.unchanged.push(row.slug);
			continue;
		}
		const entry: SeedSyncEntry = {
			slug: row.slug,
			enabled: row.enabled,
			becomesManual:
				target.ingestionMethod === 'manual_only' && row.ingestionMethod !== 'manual_only',
			changes: differing.flatMap((field) => describeChange(field, row[field], target[field]))
		};
		const known = earlier.get(row.slug) ?? [];
		const fields = differing.filter(
			(field) => !known.some((settings) => isDeepStrictEqual(row[field], settings[field]))
		);
		if (fields.length > 0) report.handEdited.push({ ...entry, fields });
		else pending.push({ row, target, entry });
	}

	// Two active sources cannot share a URL. Go round until nothing moves, so a
	// source can take a URL that another one gives up in the same sync.
	const active = new Map<string, Pick<SourceRow, 'slug' | 'sourceUrl' | 'fetchUrl'>>(
		rows.filter((row) => !isRetired(row)).map((row) => [row.id, row])
	);
	const holderOf = ({ row, target }: Candidate) =>
		[...active].find(
			([id, other]) =>
				id !== row.id &&
				(other.sourceUrl === target.sourceUrl ||
					(target.fetchUrl !== null && other.fetchUrl === target.fetchUrl))
		)?.[1].slug;
	for (let moved = true; moved; ) {
		moved = false;
		const blocked: Candidate[] = [];
		for (const candidate of pending) {
			if (holderOf(candidate)) {
				blocked.push(candidate);
				continue;
			}
			const { row, target, entry } = candidate;
			active.set(row.id, { slug: row.slug, ...target });
			report.updates.push(entry);
			moved = true;
			if (!apply) continue;
			await database
				.update(sources)
				.set({
					...target,
					...(target.fetchCadence !== row.fetchCadence && {
						nextCheckAt: computeNextCheckAt(target.fetchCadence, row.lastCheckedAt ?? new Date())
					})
				})
				.where(eq(sources.id, row.id));
		}
		pending = blocked;
	}
	for (const candidate of pending)
		report.conflicts.push({ ...candidate.entry, heldBy: holderOf(candidate)! });

	return report;
}

const HIDDEN = '[hidden]';
/** Setting names whose values are credentials. `headers` hides every header value. */
const SECRET_NAME =
	/^headers$|token|secret|passw|credential|cookie|signature|auth(?!or)|key$|api[-_]?key/i;
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** Hide credentials in text: named values, URL logins, bearer tokens, long random strings. */
function maskText(text: string): string {
	if (/^(?=.*\d)(?=.*[a-z])[\w.~+/=-]{20,}$/i.test(text)) return HIDDEN;
	return text
		.replace(/(:\/\/)[^\s/@]+@/g, `$1${HIDDEN}@`)
		.replace(/\bbearer\s+\S+/gi, `Bearer ${HIDDEN}`)
		.replace(
			/((?:key|token|secret|passw(?:or)?d|auth|signature|sig)["']?\s*[:=]\s*["']?)(?!ENV:)[^\s&"'#,]+/gi,
			`$1${HIDDEN}`
		)
		.replace(/(?=\w*\d)(?=\w*[a-z])\w{20,}/gi, HIDDEN);
}

function mask(value: unknown, secret: boolean): unknown {
	if (Array.isArray(value)) return value.map((entry) => mask(entry, secret));
	if (isPlainObject(value))
		return Object.fromEntries(
			Object.entries(value).map(([key, entry]) => [
				key,
				mask(entry, secret || SECRET_NAME.test(key))
			])
		);
	if (value === null || typeof value === 'boolean') return value;
	// `ENV:NAME` says which variable holds the credential, not the credential.
	if (secret) return typeof value === 'string' && /^ENV:\w+$/.test(value) ? value : HIDDEN;
	return typeof value === 'string' ? maskText(value) : value;
}

/** One line per setting that differs, with credentials hidden. */
export function describeChange(
	field: string,
	from: unknown,
	to: unknown,
	secret = false
): SettingChange[] {
	if (isDeepStrictEqual(from, to)) return [];
	if (isPlainObject(from) && isPlainObject(to))
		return [...new Set([...Object.keys(from), ...Object.keys(to)])].flatMap((key) =>
			describeChange(`${field}.${key}`, from[key], to[key], secret || SECRET_NAME.test(key))
		);
	const show = (value: unknown) =>
		value === undefined || value === null ? '(none)' : JSON.stringify(mask(value, secret));
	return [{ field, from: show(from), to: show(to) }];
}

/** The report as text for the operator. */
export function formatSeedSync(report: SeedSyncReport, applied: boolean): string {
	const lines: string[] = [];
	const section = (title: string, body: string[]) => {
		if (body.length > 0) lines.push(title, ...body, '');
	};
	const list = (slugs: string[]) => slugs.map((slug) => `  ${slug}`);
	const describe = (entry: SeedSyncEntry, notes: string[]) => [
		`  ${entry.slug}`,
		...notes.map((note) => `    ! ${note}`),
		...entry.changes.map((change) => `    ${change.field}: ${change.from} -> ${change.to}`)
	];
	const stillFetched = (entry: SeedSyncEntry) =>
		entry.becomesManual
			? [
					`The seed file makes this source manual, but it was skipped.${entry.enabled ? ' It is enabled, so it can still be fetched.' : ''}`
				]
			: [];

	section(
		applied ? 'Updated:' : 'Would update:',
		report.updates.flatMap((entry) =>
			describe(
				entry,
				entry.becomesManual
					? [
							`Becomes manual, so it is not fetched on a schedule.${entry.enabled ? ' It is currently enabled.' : ''}`
						]
					: []
			)
		)
	);
	section(
		'Skipped, probably edited by hand (review these in the admin):',
		report.handEdited.flatMap((entry) =>
			describe(entry, [
				`Not a value from any version of the seed file: ${entry.fields.join(', ')}`,
				...stillFetched(entry)
			])
		)
	);
	section(
		'Skipped, another active source has the URL:',
		report.conflicts.flatMap((entry) =>
			describe(entry, [`URL in use by ${entry.heldBy}`, ...stillFetched(entry)])
		)
	);
	section('Skipped, deprecated or disabled:', list(report.retired));
	section('In the seed file but not in the database (not added):', list(report.notInDatabase));
	section('In the database but not in the seed file (not changed):', list(report.notInSeed));

	const count = report.updates.length;
	lines.push(
		count === 0
			? `Nothing to change. ${report.unchanged.length} sources already match the seed file.`
			: applied
				? `Updated ${count} sources. ${report.unchanged.length} already matched.`
				: `Dry run: ${count} sources would change. Nothing was written. Add --apply to write.`
	);
	return lines.join('\n');
}
