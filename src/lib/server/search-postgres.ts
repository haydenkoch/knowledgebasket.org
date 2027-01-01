import { and, asc, desc, eq, inArray, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { eventTypeGroups } from '$lib/data/formSchema';
import type {
	CoilKey,
	EventItem,
	FundingItem,
	JobItem,
	RedPagesItem,
	ToolboxItem
} from '$lib/data/kb';
import { db } from './db';
import {
	events,
	funding,
	jobs,
	redPagesBusinesses as businesses,
	toolboxResources as resources
} from './db/schema';
import { publicRowToEventItem, upcomingEvent } from './events';
import { publicRowToItem as publicFunding } from './funding';
import { isFundingClosed } from '$lib/utils/funding-status';
import { SITE_TIME_ZONE } from '$lib/utils/deadline';
import {
	deadlineCutoffSql,
	fundingStatusNow,
	fundingStillOpen,
	jobStatusNow,
	jobStillOpen
} from './content-expiry';
import { publicRowToItem as publicJob } from './jobs';
import { applicants, jobType, renamedFilters } from './label-spellings';
import { publicRowToItem as publicBusiness } from './red-pages';
import { publicRowToItem as publicResource } from './toolbox';
import { ACCENTED, foldText, MARKS, PLAIN } from '$lib/search/fold';
import { fold } from './search-fold';
import type { SearchFilters, SearchRequest, SearchResult } from './search-contracts';

// A rolling program can have a past deadline for one round. Use the same cutoff as listing cards.
const status = sql`case
	when ${funding.applicationStatus} ~* '(rolling|ongoing)' then 'rolling'
	when ${deadlineCutoffSql(funding.deadline)} <= now() then 'closed'
	when ${funding.applicationStatus} ~* '(coming[ _-]*soon|upcoming)' then 'coming_soon'
	else coalesce(nullif(lower(trim(${funding.applicationStatus})), ''), 'open') end`;
const eventType = sql`case ${sql.join(
	eventTypeGroups.map(
		(group) =>
			sql`when coalesce(${events.types}, array[${events.type}]) && array[${sql.join(
				group.tags.map((tag) => sql`${tag}`),
				sql`, `
			)}]::text[] then ${group.label}::text`
	),
	sql` `
)} else ${events.type} end`;

/**
 * The fold for a row's whole text. translate() is far too slow on long text, so the marks go
 * one replace() each and accents are folded only in the rows that have one.
 */
// The calendar day a row falls on for the date filter, by the same rule as the events pages:
// a day stored at UTC midnight is that date; any other instant belongs to its Pacific day.
const siteDay = (value: SQLWrapper) => sql`(case
	when ${value} = date_trunc('day', ${value}, 'UTC') then (${value} at time zone 'UTC')::date
	else (${value} at time zone ${SITE_TIME_ZONE})::date end)`;

const replaceEach = (value: SQL, from: string, to: string) =>
	[...from].reduce((inner, char, at) => sql`replace(${inner}, ${char}, ${to[at] ?? ''})`, value);
const foldLong = (value: SQL) =>
	sql`select case when octet_length(marked) > char_length(marked) and marked ~ ${`[${ACCENTED}]`}
		then ${replaceEach(sql`marked`, ACCENTED, PLAIN)} else marked end as text
		from (select ${replaceEach(sql`lower(${value})`, MARKS, '')} as marked offset 0) lowered offset 0`;

// Short forms people type for names that listings usually spell out, and the reverse.
const ABBREVIATIONS: Record<string, string> = {
	ana: 'administration for native americans',
	bia: 'bureau of indian affairs',
	cdfi: 'community development financial institution',
	hud: 'housing and urban development',
	icwa: 'indian child welfare act',
	ihs: 'indian health service',
	mmip: 'missing and murdered indigenous people',
	mmiw: 'missing and murdered indigenous women',
	nagpra: 'native american graves protection and repatriation act',
	ncai: 'national congress of american indians',
	rfp: 'request for proposals',
	rfq: 'request for qualifications',
	tanf: 'temporary assistance for needy families',
	tek: 'traditional ecological knowledge',
	tero: 'tribal employment rights',
	thpo: 'tribal historic preservation'
};

/** Each word of the query, as the spellings that count as that word. */
function queryWords(q: string): string[][] {
	return q
		.trim()
		.split(/\s+/)
		.flatMap((token) => {
			// "pow-wow" is one word, written powwow, pow-wow or pow wow.
			const spaced = foldText(token.replace(/[-\u2010\u2011]+/g, ' '))
				.trim()
				.split(/ +/)
				.filter(Boolean);
			if (spaced.length > 1 && /[-\u2010\u2011]/.test(token))
				return [[spaced.join(''), spaced.join(' ')]];
			return spaced.map((word) => {
				const spellings = [word];
				if (word.length > 4 && word.endsWith('ies')) spellings.push(word.slice(0, -3) + 'y');
				else if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss'))
					spellings.push(word.slice(0, -1));
				if (ABBREVIATIONS[word]) spellings.push(ABBREVIATIONS[word]);
				return spellings;
			});
		})
		.slice(0, 12);
}

/** The query as typed, plus the same query with a spelled-out name shortened or two words joined. */
function queryReadings(q: string): string[][][] {
	const words = queryWords(q);
	const readings = [words];
	const typed = words.map(([word]) => word).join(' ');
	let shortened = typed;
	for (const [short, long] of Object.entries(ABBREVIATIONS))
		shortened = ` ${shortened} `.replace(` ${long} `, ` ${short} `).trim();
	if (shortened !== typed) readings.push(queryWords(shortened));
	// "pow wow" also finds powwow.
	if (words.length === 2) readings.push([[words[0][0] + words[1][0]]]);
	return readings;
}

const escapeRegex = (char: string) => char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A pattern for the word with one letter wrong, missing, extra or swapped with its neighbour. */
function nearMisses(word: string): string {
	const chars = [...word].map(escapeRegex);
	const join = (...parts: string[][]) => parts.flat().join('');
	const patterns = new Set<string>();
	for (let i = 1; i < chars.length; i++) {
		patterns.add(join(chars.slice(0, i), ['.?'], chars.slice(i + 1)));
		patterns.add(join(chars.slice(0, i), ['.'], chars.slice(i)));
		if (i < chars.length - 1)
			patterns.add(join(chars.slice(0, i), [chars[i + 1], chars[i]], chars.slice(i + 2)));
	}
	return `(${[...patterns].join('|')})`;
}

/** The near-miss pattern grows with the square of the word, and the database refuses a huge one. */
const LONGEST_FUZZY_WORD = 40;

/**
 * True when the folded text has the word. Up to four letters must start a word, so "bia" does
 * not find "Columbia"; longer words may sit anywhere.
 */
function hasWord(text: SQLWrapper, spellings: string[], fuzzy: boolean): SQL {
	const tests = spellings.map((word) =>
		fuzzy && word.length > 4 && word.length <= LONGEST_FUZZY_WORD
			? sql`${text} ~ ${nearMisses(word)}`
			: word.length > 4
				? sql`strpos(${text}, ${word}) > 0`
				: sql`(strpos(${text}, ${word}) > 0 and ${text} ~ ${'(^|[^[:alnum:]])' + escapeRegex(word)})`
	);
	return tests.length === 1 ? tests[0] : sql`(${sql.join(tests, sql` or `)})`;
}

type Facets = Partial<Record<keyof SearchFilters, SQLWrapper>>;
const scopes = {
	events: {
		table: events,
		title: events.title,
		date: events.startDate,
		fields: [events.location, events.region, events.type, events.types, events.hostOrg],
		facets: { region: events.region, type: eventType, cost: events.cost }
	},
	funding: {
		table: funding,
		title: funding.title,
		date: funding.deadline,
		fields: [
			funding.funderName,
			funding.region,
			funding.amountDescription,
			funding.fundingType,
			funding.focusAreas,
			funding.eligibilityType,
			funding.applicationStatus
		],
		facets: { type: funding.fundingType, status, eligibilityType: applicants }
	},
	jobs: {
		table: jobs,
		title: jobs.title,
		date: jobs.applicationDeadline,
		fields: [
			jobs.employerName,
			jobs.region,
			jobs.location,
			jobs.jobType,
			jobs.sector,
			jobs.seniority,
			jobs.workArrangement
		],
		facets: {
			type: jobType,
			sector: jobs.sector,
			level: jobs.seniority,
			workArrangement: jobs.workArrangement,
			indigenousPriority: sql`case when ${jobs.indigenousPriority} then 'yes' end`
		}
	},
	redpages: {
		table: businesses,
		title: businesses.name,
		date: businesses.publishedAt,
		fields: [
			businesses.tribalAffiliation,
			businesses.region,
			businesses.serviceType,
			businesses.city,
			businesses.state
		],
		facets: { serviceType: businesses.serviceType, region: businesses.region }
	},
	toolbox: {
		table: resources,
		title: resources.title,
		date: sql`coalesce(${resources.publishDate}, ${resources.publishedAt})`,
		fields: [
			resources.body,
			resources.sourceName,
			resources.author,
			resources.mediaType,
			resources.category
		],
		facets: { mediaType: resources.mediaType, category: resources.category }
	}
};

function listed(scope: CoilKey) {
	const { table } = scopes[scope];
	return and(
		eq(table.status, 'published'),
		sql`${table.unlisted} is not true`,
		// Same open rule as the listing pages, so an expired listing the sweep has not
		// closed yet never shows in search.
		scope === 'jobs' ? jobStillOpen : scope === 'funding' ? fundingStillOpen : undefined
	);
}

function subsection(id: string) {
	switch (id) {
		case 'indigenous-economic-futures':
			return sql`${resources.category} ~* '(indigenous economic futures|economic development)'`;
		case 'tribal-govts-enterprises':
			return sql`${resources.category} ilike '%tribal allies%'`;
		case 'toolkits':
			return sql`${resources.mediaType} ilike '%toolkit%'`;
		case 'agency-policy-docs':
			return sql`${resources.mediaType} ~* '(policy document|report)'`;
		case 'library':
			return sql`coalesce(${resources.mediaType}, '') !~* '(toolkit|policy document|report)'`;
	}
}

type Items = {
	events: EventItem;
	funding: FundingItem;
	jobs: JobItem;
	redpages: RedPagesItem;
	toolbox: ToolboxItem;
};
type Presenters = { [Scope in CoilKey]: { toResult: (item: Items[Scope]) => SearchResult } };
type Page = { where: SQL | undefined; orderBy: SQL[]; limit: number; offset: number; rank: SQL };

// Grouped search always uses the first page, so the count can travel on its
// rows. Browse requests need facet counts even when a filter has no matches.
async function pageItems(
	scope: CoilKey,
	page: Page,
	presenters: Presenters,
	grouped: boolean,
	staff: boolean
) {
	const { rank, ...rest } = page;
	const options = {
		...rest,
		extras: {
			matchCount: (grouped ? sql<number>`count(*) over()::int` : sql<number>`0`).as('match_count'),
			rank: sql<number>`(${rank})::int`.as('match_rank'),
			statusNow: sql<string>`${
				scope === 'jobs'
					? jobStatusNow
					: scope === 'funding'
						? fundingStatusNow
						: scopes[scope].table.status
			}`.as('status_now')
		}
	};
	function present<T extends { matchCount: number; rank: number; statusNow: string }>(
		rows: T[],
		map: (row: T) => SearchResult
	) {
		// The first row's rank lets a search of every section lead with the best match.
		const results = staff
			? rows.map((row) => ({ ...map(row), status: row.statusNow }))
			: rows.map(map);
		return { results, total: rows[0]?.matchCount ?? 0, best: rows[0]?.rank };
	}
	switch (scope) {
		case 'events':
			return present(await db.query.events.findMany(options), (row) =>
				presenters.events.toResult(publicRowToEventItem(row))
			);
		case 'funding':
			return present(await db.query.funding.findMany(options), (row) => {
				const item = publicFunding(row);
				if (isFundingClosed(item)) item.applicationStatus = 'closed';
				return presenters.funding.toResult(item);
			});
		case 'jobs':
			return present(await db.query.jobs.findMany(options), (row) =>
				presenters.jobs.toResult(publicJob(row))
			);
		case 'redpages':
			return present(await db.query.redPagesBusinesses.findMany(options), (row) =>
				presenters.redpages.toResult(publicBusiness(row))
			);
		case 'toolbox':
			return present(await db.query.toolboxResources.findMany(options), (row) =>
				presenters.toolbox.toResult(publicResource(row))
			);
	}
}

export async function searchContent(
	scope: CoilKey,
	request: SearchRequest,
	presenters: Presenters
) {
	const { table, title, fields, date, facets } = scopes[scope];
	const fuzzy = Boolean(request.fuzzy);
	const readings = queryReadings(request.q);
	const words = readings[0];
	const text = foldLong(
		sql`concat_ws(' ', ${sql.join([title, table.description, table.tags, ...fields], sql`, `)})`
	);
	// Fold each row once, however many words are tested against it.
	const folded = sql`folded.text`;
	const textMatches = words.length
		? sql`exists (select 1 from (${text}) folded where ${sql.join(
				readings.map(
					(reading) =>
						sql`(${sql.join(
							reading.map((word) => hasWord(folded, word, fuzzy)),
							sql` and `
						)})`
				),
				sql` or `
			)})`
		: undefined;
	const visible = and(
		listed(scope),
		// Like the events page, past events show only when the request reaches back for them.
		scope === 'events' && !request.dateFrom ? upcomingEvent : undefined
	);
	// Staff look for listings in any state. Only a checked moderator or admin gets this surface.
	const staff = request.surface === 'admin';
	// These public suggestions describe listing metadata that may never appear in the text.
	const phrase = words.map(([word]) => word).join(' ');
	const suggestedMatch = staff
		? undefined
		: scope === 'funding' && (phrase === 'grant deadline' || phrase === 'grant deadlines')
			? and(
					sql`concat_ws(' ', ${funding.fundingType}, ${funding.fundingTypes}, ${funding.title}) ~* '[[:<:]]grants?[[:>:]]'`,
					sql`${deadlineCutoffSql(funding.deadline)} > now()`
				)
			: scope === 'jobs' && phrase === 'tribal employment'
				? sql`concat_ws(' ', ${jobs.employerName}, ${jobs.sector}, ${jobs.sectors}) ~* '[[:<:]](tribal|tribes?|nation|pueblo|rancheria)[[:>:]]'`
				: undefined;
	const base = and(
		staff ? undefined : visible,
		or(textMatches, suggestedMatch),
		request.dateFrom ? sql`${siteDay(date)} >= ${request.dateFrom}::date` : undefined,
		request.dateTo ? sql`${siteDay(date)} <= ${request.dateTo}::date` : undefined
	);
	const entries = Object.entries<SQLWrapper>(facets as Facets);
	const renamed = renamedFilters[scope];
	const selected = and(
		...entries.map(([key, field]) => {
			let values = request.filters[key as keyof SearchFilters];
			if (!values?.length) return undefined;
			// A list matches when it names any of the chosen values.
			if (key === renamed?.key) values = values.map(renamed.current);
			return field === applicants
				? sql`${field} && array[${sql.join(
						values.map((value) => sql`${value}`),
						sql`, `
					)}]::text[]`
				: inArray(sql`${field}`, values);
		}),
		scope === 'toolbox' ? or(...(request.filters.subsection ?? []).map(subsection)) : undefined
	);
	const sort =
		request.sort === 'title'
			? asc(title)
			: request.sort === 'date'
				? scope === 'funding'
					? sql`case when ${deadlineCutoffSql(funding.deadline)} > now() then ${funding.deadline} else null end asc nulls last`
					: scope === 'toolbox'
						? sql`${date} desc nulls last`
						: sql`${date} asc nulls last`
				: desc(table.updatedAt);
	// The whole query as the title, then at its start, then inside it; after that, the more
	// of the words the title has, in any order, the higher it ranks.
	const foldedTitle = sql`' ' || btrim(regexp_replace(${fold(title)}, ' +', ' ', 'g'))`;
	const titleRank = words.length
		? sql`case when ${foldedTitle} = ${' ' + phrase} then 0
			when strpos(${foldedTitle}, ${' ' + phrase}) = 1 then 1
			when strpos(${foldedTitle}, ${phrase}) > 0 then 2
			else ${3 + words.length}::int - (${sql.join(
				words.map((word) => sql`(${hasWord(foldedTitle, word, fuzzy)})::int`),
				sql` + `
			)}) end`
		: sql`0`;

	const rank =
		suggestedMatch && textMatches
			? sql`case when ${textMatches} then ${titleRank} else ${4 + words.length} end`
			: titleRank;

	const grouped = request.scope === 'all';
	const page = pageItems(
		scope,
		{
			where: and(base, selected),
			orderBy: [
				...(request.sort === 'relevance' && words.length ? [rank] : []),
				// Among equal matches, what visitors can see comes before old and unpublished copies.
				...(staff ? [sql`(${visible}) is not true`] : []),
				sort,
				desc(table.updatedAt),
				asc(table.id)
			],
			rank,
			limit: request.limit,
			offset: (request.page - 1) * request.limit
		},
		presenters,
		grouped,
		staff
	);
	const counts: Record<string, Record<string, number>> = {};
	if (grouped) return { ...(await page), counts };

	// Materialize only the facet columns, so matching text is evaluated once
	// for all of the counts. Column names come from the fixed scope definitions.
	const columns = entries.map(([key, field]) => sql`${field} as ${sql.identifier(key)}`);
	const buckets = entries.map(([key, field]) =>
		field === applicants
			? sql`union all select ${key}::text, item, count(*)::int from matches, unnest(${sql.identifier(key)}) item group by 2`
			: sql`union all select ${key}::text, ${sql.identifier(key)}::text, count(*)::int from matches group by 2`
	);
	const [{ results, best }, summary] = await Promise.all([
		page,
		db.execute<{ facet: string | null; value: string | null; count: number }>(sql`
    with matches as (select ${sql.join(columns, sql`, `)}, ${selected ?? sql`true`} as selected from ${table} where ${base})
    select null::text as facet,null::text as value,count(*) filter(where selected)::int as count from matches
    ${sql.join(buckets, sql` `)}`)
	]);
	let total = 0;
	for (const row of summary) {
		if (!row.facet) total = row.count;
		else if (row.value) (counts[row.facet] ??= Object.create(null))[row.value] = row.count;
	}
	return { results, total, counts, best };
}
