import type { FetchErrorCategory } from '$lib/server/ingestion/types';
import { friendly, healthLabel, sourceStatusLabel } from './labels';

/** Shown beside a check button that cannot be used while the import service is down. */
export const checksPaused = 'Checks are paused. The import service is off.';

/** Plain words for a check that could not run. The stored check keeps the original error. */
export function importProblem(error?: string, latest?: SourceCheck) {
	if (error?.includes('ingestion service')) return checksPaused;
	if (error?.includes('another runner'))
		return 'This source is already being checked. Try again in a few minutes.';
	return latest && ['bad', 'warn'].includes(latest.tone)
		? 'The check did not work. The reason is listed under the latest check.'
		: 'The check did not work. Try again later.';
}

export const adapterLabel: Record<string, string> = {
	rss_generic: 'RSS feed',
	ical_generic: 'Calendar feed',
	html_selector: 'Web page',
	api_json: 'Data feed',
	grants_gov_api: 'Grants.gov',
	usajobs_api: 'USAJOBS'
};

/** The reader for each way of checking that only one reader fits. */
export const readerFor: Record<string, string> = {
	rss_import: 'rss_generic',
	ical_import: 'ical_generic',
	html_scrape: 'html_selector'
};

/** Shown when no answer came back for a check. */
export const checkLost =
	'The check did not start. Check your connection and that you are still signed in, then try again.';

/** What a source can bring in, in the order staff see it. */
export const coils = ['events', 'funding', 'jobs', 'red_pages', 'toolbox'] as const;

type Tone = 'good' | 'warn' | 'bad' | 'none';
export type SourceState = { key: string; label: string; tone: Tone; problem: boolean };

type SourceFacts = {
	status: string;
	healthStatus: string;
	enabled: boolean;
	quarantined: boolean;
	ingestionMethod: string;
	adapterType: string | null;
};
type SourceAddresses = {
	sourceUrl: string;
	fetchUrl: string | null;
	adapterConfig: unknown;
};

/** An address in the reader settings. Checks read it before any other. */
export function readerAddress(config: unknown) {
	const address = (config as { fetchUrl?: unknown } | null)?.fetchUrl;
	return typeof address === 'string' ? address.trim() : '';
}

/** The field with the address that checks really read. Same order as `selectSourceUrl`. */
export function addressField(source: SourceAddresses) {
	const address = readerAddress(source.adapterConfig) || source.fetchUrl;
	return address && address !== source.sourceUrl ? 'fetchUrl' : 'sourceUrl';
}

const problems: Record<string, Tone> = {
	broken: 'bad',
	auth_required: 'bad',
	degraded: 'warn',
	stale: 'warn'
};
export const isManual = (method: string) =>
	method === 'manual_only' || method === 'manual_with_reminder';

/** The one thing staff need to know about a source, from its six stored settings. */
export function sourceState(source: SourceFacts): SourceState {
	const quiet = (key: string): SourceState => ({
		key,
		label: friendly(sourceStatusLabel, key),
		tone: 'none',
		problem: false
	});
	// A retired source is finished with, whatever was wrong with it before.
	if (source.status === 'deprecated') return quiet('deprecated');
	if (source.quarantined) return { key: 'hold', label: 'On hold', tone: 'warn', problem: true };
	const manual = isManual(source.ingestionMethod);
	// There is nothing to set up for a source that staff check themselves.
	if (
		source.status === 'manual_only' ||
		(manual && ['discovered', 'configuring'].includes(source.status))
	)
		return quiet('manual_only');
	// Its reader is chosen, so it can run as soon as checks are turned on.
	if (source.status === 'discovered' && source.adapterType) return quiet('disabled');
	if (source.status !== 'active') return quiet(source.status);
	if (!source.enabled) return quiet('disabled');
	if (manual) return quiet('manual_only');
	// Staff act the same way on both, so they share one name.
	const key = source.healthStatus === 'unhealthy' ? 'broken' : source.healthStatus;
	return {
		key,
		label: friendly(healthLabel, key),
		tone: problems[key] ?? (key === 'healthy' ? 'good' : 'none'),
		problem: key in problems
	};
}

const order: Tone[] = ['bad', 'warn', 'good', 'none'];
/** Problems first, then working sources, then the ones that are not being checked. */
export const byUrgency = (
	a: { name: string; state: SourceState },
	b: { name: string; state: SourceState }
) =>
	order.indexOf(a.state.tone) - order.indexOf(b.state.tone) ||
	Number(b.state.key === 'unknown') - Number(a.state.key === 'unknown') ||
	a.name.localeCompare(b.name);

const failures: Record<FetchErrorCategory, string> = {
	network: 'The website could not be reached',
	timeout: 'The website took too long to answer',
	rate_limit: 'The website asked us to check less often',
	server_error: 'The website had a problem',
	auth: 'The website asks for a sign-in',
	not_found: 'The page was not found',
	parse: 'The page could not be read',
	unknown: 'The check did not finish'
};
export const failureText = (category?: string | null) =>
	failures[(category ?? 'unknown') as FetchErrorCategory] ?? failures.unknown;

/** What staff wrote when they put a source on hold. Undefined when they wrote nothing. */
export function holdReason(stored?: string | null) {
	const reason = stored?.trim();
	return reason && !/^Quarantined (by operator|from config page)$/.test(reason)
		? reason
		: undefined;
}

/** Why a source needs attention. Undefined when it does not. */
export function problemText(
	source: SourceFacts & { quarantineReason: string | null; consecutiveFailureCount: number },
	lastFailure?: string | null
): string | undefined {
	const { key, problem } = sourceState(source);
	if (!problem) return;
	if (key === 'hold') {
		return holdReason(source.quarantineReason) ?? 'Not checked until someone removes the hold';
	}
	if (key === 'auth_required') return failures.auth;
	if (key === 'stale') return 'The page has not changed for a while';
	const count = source.consecutiveFailureCount;
	if (!count) return 'Some recent checks did not work';
	const reason = failureText(lastFailure);
	return count === 1 ? reason : `${reason}. ${count} checks in a row failed`;
}

const nextSteps: Partial<Record<FetchErrorCategory, string>> = {
	auth: 'Look for a page that is open to everyone, or check this one by hand.',
	not_found: 'Find where the listings are now and change the address.',
	parse: 'The page may have a new design. How it is read is set under Technical details.',
	rate_limit: 'Choose a longer time between checks.'
};
/** What staff can do about a problem. Undefined when nothing is wrong. */
export function problemStep(
	source: SourceFacts & { consecutiveFailureCount: number },
	lastFailure?: string | null
): string | undefined {
	const { key, problem } = sourceState(source);
	if (!problem) return;
	if (key === 'hold') return 'Look at what it found, then remove the hold or retire it.';
	if (key === 'auth_required') return nextSteps.auth;
	if (key === 'stale') return 'Open the website to see if the listings moved to another page.';
	return (
		nextSteps[lastFailure as FetchErrorCategory] ??
		(source.consecutiveFailureCount > 1
			? 'Open the website. If it works there, the address that is checked may need to change.'
			: 'This often passes by itself at the next check.')
	);
}

/** The setting that fixes a problem, so staff don't have to look for it. */
export function problemFix(
	source: SourceFacts & SourceAddresses & { consecutiveFailureCount: number },
	lastFailure?: string | null
): { field: string; label: string } | undefined {
	const { key, problem } = sourceState(source);
	if (!problem || key === 'hold') return;
	if (key !== 'auth_required' && key !== 'stale') {
		if (lastFailure === 'parse') return { field: 'adapterType', label: 'Change how it is read' };
		if (lastFailure === 'rate_limit')
			return { field: 'fetchCadence', label: 'Change how often it is checked' };
		if (!nextSteps[lastFailure as FetchErrorCategory] && source.consecutiveFailureCount <= 1)
			return;
	}
	return { field: addressField(source), label: 'Change the address that is checked' };
}

const nouns: Record<string, [string, string]> = {
	events: ['event', 'events'],
	funding: ['funding listing', 'funding listings'],
	jobs: ['job', 'jobs'],
	red_pages: ['business', 'businesses'],
	toolbox: ['resource', 'resources']
};
/** "3 events", or "3 items" for a source that brings in more than one kind. */
export function countOf(count: number, coils: string[], describe = '') {
	const [one, many] = (coils.length === 1 && nouns[coils[0]]) || ['item', 'items'];
	return [count, describe, count === 1 ? one : many].filter((part) => part !== '').join(' ');
}

export type SourceCheck = {
	id: string;
	at: Date;
	tone: Tone;
	text: string;
	/** What was on the page, such as "Read 12 items: 3 new, 9 already listed." */
	read?: string;
	byStaff: boolean;
	technical: Record<string, unknown>;
};

type Run = {
	id: string;
	status: string;
	trigger: string;
	startedAt: Date;
	durationMs: number | null;
	itemsFetched: number;
	itemsNew: number;
	itemsUpdated: number;
	itemsDuplicate: number;
	itemsFailed: number;
	candidatesCreated: number;
	autoApprovedCount: number;
	warnings: unknown;
	errors: unknown;
	metrics?: unknown;
	stages?: unknown;
};
type FetchLog = {
	id: string;
	attemptedAt: Date;
	status: string;
	httpStatusCode: number | null;
	responseTimeMs: number | null;
	itemsFound: number | null;
	itemsNew: number | null;
	errorCategory: string | null;
	errorMessage: string | null;
};

type Finds = Pick<Run, 'itemsNew' | 'itemsUpdated' | 'candidatesCreated' | 'autoApprovedCount'>;
/** What a finished check brought in. */
export function foundText(run: Finds, coils: string[]) {
	if (!run.candidatesCreated) return 'Nothing new';
	const kind = !run.itemsUpdated ? 'new' : run.itemsNew ? 'new or changed' : 'changed';
	const published = run.autoApprovedCount ? `, ${run.autoApprovedCount} published by itself` : '';
	return `Found ${countOf(run.candidatesCreated, coils, kind)}${published}`;
}

function runText(run: Run, log: FetchLog | undefined, coils: string[]) {
	if (run.status === 'running') return 'Checking now';
	if (run.status !== 'failed') return foundText(run, coils);
	return run.candidatesCreated
		? `${foundText(run, coils)}, but some could not be read`
		: failureText(log?.errorCategory);
}

/** "3 new, 9 already listed", leaving out what there is none of. */
export const countList = (counts: [number, string][]) =>
	counts.flatMap(([count, what]) => (count ? `${count} ${what}` : [])).join(', ');

function readText(run: Run) {
	if (!run.itemsFetched) return;
	// Checks from before each count was kept do not have it.
	const {
		endedEventsSkipped: over = 0,
		closedListingsSkipped: closed = 0,
		titlesSkipped = 0
	} = (run.metrics ?? {}) as Record<string, number | undefined>;
	const parts = countList([
		[run.itemsNew - over - closed - titlesSkipped, 'new'],
		[over, 'already over'],
		[closed, 'already closed'],
		[titlesSkipped, 'left out by title'],
		[run.itemsUpdated, 'changed'],
		[run.itemsDuplicate, 'already listed'],
		[run.itemsFailed, 'could not be read']
	]);
	return `Read ${countOf(run.itemsFetched, [])}${parts && ': ' + parts}.`;
}

/** Runs and their page requests are stored apart. Staff see one line for each check. */
export function sourceChecks(runs: Run[], logs: FetchLog[], coils: string[]): SourceCheck[] {
	const unused = new Set(logs);
	const checks = runs.map((run): SourceCheck => {
		// The request is saved when the run ends, so match it to the closest start before it.
		const end = run.startedAt.getTime() + (run.durationMs ?? 0) + 5 * 60_000;
		const log = [...unused].find(
			({ attemptedAt }) =>
				attemptedAt.getTime() >= run.startedAt.getTime() - 60_000 && attemptedAt.getTime() <= end
		);
		if (log) unused.delete(log);
		return {
			id: run.id,
			at: run.startedAt,
			tone:
				run.status === 'running'
					? 'none'
					: run.status !== 'failed'
						? 'good'
						: run.candidatesCreated
							? 'warn'
							: 'bad',
			text: runText(run, log, coils),
			read: readText(run),
			byStaff: run.trigger === 'admin_retry' || run.trigger === 'manual_import',
			technical: { run, request: log }
		};
	});
	const failed = (log: FetchLog) => log.status === 'failure' || log.status === 'timeout';
	return [
		...checks,
		...[...unused].map(
			(log): SourceCheck => ({
				id: log.id,
				at: log.attemptedAt,
				tone: failed(log) ? 'bad' : 'good',
				text: failed(log)
					? failureText(log.errorCategory)
					: log.itemsNew
						? `Found ${countOf(log.itemsNew, coils, 'new')}`
						: 'Nothing new',
				byStaff: false,
				technical: { request: log }
			})
		)
	].sort((a, b) => b.at.getTime() - a.at.getTime());
}
