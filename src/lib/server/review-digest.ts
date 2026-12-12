/**
 * Weekly email to reviewers covering the import pipeline: what is waiting for
 * review, what trusted sources published on their own, and which sources need
 * attention.
 *
 * The web app checks every 15 minutes whether the digest is due. It is due once
 * per weekly slot (Monday 08:00 Pacific). A server sends it only after claiming
 * the slot in site_settings with one conditional upsert, so several replicas or
 * restarts send it once. If every send fails, the claim is released and the
 * next check tries again.
 */
import { and, asc, count, eq, gte, inArray, isNull, like, or, sql } from 'drizzle-orm';
import { db, type DbExecutor } from '$lib/server/db';
import {
	canonicalRecords,
	importedCandidates,
	mergeHistory,
	siteSettings,
	sources,
	user
} from '$lib/server/db/schema';
import { PRIVILEGED_ROLES } from '$lib/server/access-control';
import { resolveRuntimeOrigin } from '$lib/server/runtime-config';
import { SITE_TIME_ZONE, zonedParts, zonedTime } from '$lib/utils/deadline';

export const REVIEW_DIGEST_SETTING_KEY = 'review_digest_last_slot';
/** Monday, as in Date.getUTCDay(). */
export const REVIEW_DIGEST_WEEKDAY = 1;
export const REVIEW_DIGEST_HOUR = 8;

const WAITING_STATUSES = ['pending_review', 'needs_info'] as const;
const ATTENTION_HEALTH = ['degraded', 'unhealthy', 'stale', 'broken', 'auth_required'] as const;
const FAILURE_THRESHOLD = 3;
const ITEM_LIMIT = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

const COIL_LABELS: Record<string, string> = {
	events: 'Events',
	funding: 'Funding',
	jobs: 'Jobs',
	red_pages: 'Red Pages',
	toolbox: 'Toolbox'
};

// Matches the labels on /admin/sources/review.
const FLAG_LABELS: Record<string, string> = {
	conflicting_dates: 'Date conflict',
	ai_detected_conflict: 'AI found a conflict',
	ai_suggested_link: 'Link suggested by AI'
};

const HEALTH_LABELS: Record<string, string> = {
	degraded: 'Degraded',
	unhealthy: 'Unhealthy',
	stale: 'Stale',
	broken: 'Broken',
	auth_required: 'Needs sign-in',
	healthy: 'Failing',
	unknown: 'Failing'
};

export type DigestWaitingItem = {
	id: string;
	title: string;
	coil: string;
	sourceName: string;
	importedAt: Date;
	flags: string[];
};

export type DigestSource = {
	id: string;
	name: string;
	healthStatus: string;
	consecutiveFailureCount: number;
	lastSuccessfulFetchAt: Date | null;
};

export type ReviewDigest = {
	periodStart: Date;
	periodEnd: Date;
	waiting: { total: number; byCoil: Record<string, number>; oldest: DigestWaitingItem[] };
	autoPublished: { total: number; byCoil: Record<string, number> };
	sources: DigestSource[];
};

export type RenderedDigest = { subject: string; html: string; text: string };

export type DigestOutcome =
	| { status: 'disabled' | 'not_due' | 'claimed_elsewhere' }
	| { status: 'nothing_to_report' | 'no_recipients'; slot: string }
	| { status: 'sent'; slot: string; recipients: number; failed: number }
	| { status: 'failed'; slot: string; recipients: number };

/**
 * The most recent digest slot at or before `now`: the configured weekday and
 * hour in Pacific time.
 */
export function digestSlot(
	now: Date,
	weekday = REVIEW_DIGEST_WEEKDAY,
	hour = REVIEW_DIGEST_HOUR,
	timeZone = SITE_TIME_ZONE
): Date {
	const local = zonedParts(now, timeZone);
	const localWeekday = new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay();
	let daysBack = (localWeekday - weekday + 7) % 7;
	if (daysBack === 0 && local.hour < hour) daysBack = 7;
	return zonedTime(local.year, local.month, local.day - daysBack, hour, timeZone);
}

/** Collects what the digest reports for the week ending at `periodEnd`. */
export async function buildReviewDigest(
	periodEnd: Date,
	database: DbExecutor = db
): Promise<ReviewDigest> {
	// The previous slot, not a fixed 168 hours: across a DST change consecutive
	// slots are 167 or 169 hours apart, and each publication belongs to one week.
	const periodStart = digestSlot(new Date(periodEnd.getTime() - 1));
	const waitingFilter = inArray(importedCandidates.status, [...WAITING_STATUSES]);

	const waitingCounts = await database
		.select({ coil: importedCandidates.coil, total: count() })
		.from(importedCandidates)
		.where(waitingFilter)
		.groupBy(importedCandidates.coil);

	const oldestRows = await database
		.select({
			id: importedCandidates.id,
			coil: importedCandidates.coil,
			normalizedData: importedCandidates.normalizedData,
			qualityFlags: importedCandidates.qualityFlags,
			importedAt: importedCandidates.importedAt,
			sourceName: sources.name
		})
		.from(importedCandidates)
		.innerJoin(sources, eq(sources.id, importedCandidates.sourceId))
		.where(waitingFilter)
		.orderBy(asc(importedCandidates.importedAt), asc(importedCandidates.id))
		.limit(ITEM_LIMIT);

	// Count from merge history, which reviews never rewrite: a reviewer can later
	// approve or archive an auto-approved candidate, which changes its status.
	// approveCandidate records automatic publications with no reviewer and an
	// "Auto-approved by source-ops" note.
	const autoCounts = await database
		.select({ coil: canonicalRecords.coil, total: count() })
		.from(mergeHistory)
		.innerJoin(canonicalRecords, eq(canonicalRecords.id, mergeHistory.canonicalRecordId))
		.where(
			and(
				isNull(mergeHistory.mergedBy),
				like(mergeHistory.notes, 'Auto-approved by source-ops%'),
				gte(mergeHistory.mergedAt, periodStart),
				sql`${mergeHistory.mergedAt} < ${periodEnd.toISOString()}::timestamptz`
			)
		)
		.groupBy(canonicalRecords.coil);

	const sourceRows = await database
		.select({
			id: sources.id,
			name: sources.name,
			healthStatus: sources.healthStatus,
			consecutiveFailureCount: sources.consecutiveFailureCount,
			lastSuccessfulFetchAt: sources.lastSuccessfulFetchAt
		})
		.from(sources)
		.where(
			and(
				eq(sources.enabled, true),
				or(
					inArray(sources.healthStatus, [...ATTENTION_HEALTH]),
					gte(sources.consecutiveFailureCount, FAILURE_THRESHOLD)
				)
			)
		)
		.orderBy(asc(sources.name));

	const tally = (rows: Array<{ coil: string; total: number }>) => {
		const byCoil: Record<string, number> = {};
		let total = 0;
		for (const row of rows) {
			const value = Number(row.total);
			byCoil[row.coil] = value;
			total += value;
		}
		return { total, byCoil };
	};

	return {
		periodStart,
		periodEnd,
		waiting: {
			...tally(waitingCounts),
			oldest: oldestRows.map((row) => ({
				id: row.id,
				title: candidateTitle(row.normalizedData),
				coil: row.coil,
				sourceName: row.sourceName,
				importedAt: row.importedAt,
				flags: flagLabels(row.qualityFlags)
			}))
		},
		autoPublished: tally(autoCounts),
		sources: sourceRows
	};
}

export function digestHasContent(digest: ReviewDigest) {
	return digest.waiting.total > 0 || digest.autoPublished.total > 0 || digest.sources.length > 0;
}

/** Renders the digest as an email. Every value from the database is escaped. */
export function renderReviewDigest(digest: ReviewDigest, origin: string): RenderedDigest {
	const base = origin.replace(/\/+$/, '');
	const now = digest.periodEnd;
	const { waiting, autoPublished } = digest;

	const subjectParts: string[] = [];
	if (waiting.total > 0) subjectParts.push(`${waiting.total} waiting for review`);
	if (autoPublished.total > 0) subjectParts.push(`${autoPublished.total} published automatically`);
	if (digest.sources.length > 0)
		subjectParts.push(plural(digest.sources.length, 'source') + ' failing');
	const subject = `Knowledge Basket review: ${subjectParts.join(', ') || 'nothing new'}`;

	const html: string[] = [];
	const text: string[] = [];
	const heading = (title: string) => {
		html.push(`<h2 style="font-size:17px;margin:28px 0 8px">${escapeHtml(title)}</h2>`);
		text.push('', title, '-'.repeat(title.length));
	};
	const paragraph = (value: string) => {
		html.push(`<p style="margin:0 0 12px">${escapeHtml(value)}</p>`);
		text.push(value);
	};

	html.push(
		`<p style="margin:0 0 12px">Week ending ${escapeHtml(formatDate(now))}. ` +
			`<a href="${escapeHtml(base)}/admin/sources/review">Open the review queue</a></p>`
	);
	text.push(`Week ending ${formatDate(now)}.`, `Review queue: ${base}/admin/sources/review`);

	heading('Waiting for review');
	if (waiting.total === 0) {
		paragraph('Nothing is waiting. New imports from sources that need review will show up here.');
	} else {
		paragraph(`${plural(waiting.total, 'item')} waiting: ${coilBreakdown(waiting.byCoil)}.`);
		const shown = waiting.oldest.length;
		paragraph(shown < waiting.total ? `The ${shown} that have waited longest:` : 'Oldest first:');
		html.push('<ul style="margin:0 0 12px;padding-left:20px">');
		for (const item of waiting.oldest) {
			const link = `${base}/admin/sources/review/${encodeURIComponent(item.id)}`;
			const details = [
				COIL_LABELS[item.coil] ?? item.coil,
				item.sourceName,
				`waiting ${ageLabel(item.importedAt, now)}`,
				...item.flags
			].join(', ');
			html.push(
				`<li style="margin:0 0 6px"><a href="${escapeHtml(link)}">${escapeHtml(item.title)}</a>` +
					`<br><span style="color:#555">${escapeHtml(details)}</span></li>`
			);
			text.push(`- ${item.title} (${details})`, `  ${link}`);
		}
		html.push('</ul>');
	}

	heading('Published automatically');
	if (autoPublished.total === 0) {
		paragraph('Trusted sources published nothing on their own this week.');
	} else {
		paragraph(
			`Trusted sources published ${plural(autoPublished.total, 'item')} without review: ` +
				`${coilBreakdown(autoPublished.byCoil)}. Spot-check a few from the admin content lists.`
		);
	}

	if (digest.sources.length > 0) {
		heading('Sources that need attention');
		html.push('<ul style="margin:0 0 12px;padding-left:20px">');
		for (const source of digest.sources) {
			const link = `${base}/admin/sources/${encodeURIComponent(source.id)}`;
			const details = [
				HEALTH_LABELS[source.healthStatus] ?? source.healthStatus,
				source.consecutiveFailureCount > 0
					? `${plural(source.consecutiveFailureCount, 'failed check')} in a row`
					: null,
				source.lastSuccessfulFetchAt
					? `last worked ${ageLabel(source.lastSuccessfulFetchAt, now)} ago`
					: 'has never fetched successfully'
			]
				.filter(Boolean)
				.join(', ');
			html.push(
				`<li style="margin:0 0 6px"><a href="${escapeHtml(link)}">${escapeHtml(source.name)}</a>` +
					`<br><span style="color:#555">${escapeHtml(details)}</span></li>`
			);
			text.push(`- ${source.name} (${details})`, `  ${link}`);
		}
		html.push('</ul>');
	}

	const footer =
		'You get this weekly because you review imports on Knowledge Basket. Ask a site admin to change who receives it.';
	html.push(`<p style="margin:28px 0 0;color:#555;font-size:13px">${escapeHtml(footer)}</p>`);
	text.push('', footer);

	return {
		subject,
		html:
			"<div style=\"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;" +
			'font-size:15px;line-height:1.5;color:#1a1a1a;max-width:600px">' +
			html.join('\n') +
			'</div>',
		text: text.join('\n')
	};
}

/**
 * Who receives the digest: REVIEW_DIGEST_TO (comma-separated) when set,
 * otherwise every moderator and admin who is not banned and has a verified email.
 */
export async function digestRecipients(database: DbExecutor = db): Promise<string[]> {
	const configured = process.env.REVIEW_DIGEST_TO?.trim();
	if (configured) {
		return unique(
			configured
				.split(',')
				.map((entry) => entry.trim())
				.filter((entry) => /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(entry))
		);
	}
	const rows = await database
		.select({ email: user.email })
		.from(user)
		.where(
			and(
				inArray(user.role, [...PRIVILEGED_ROLES]),
				eq(user.banned, false),
				eq(user.emailVerified, true)
			)
		);
	return unique(rows.map((row) => row.email.trim()).filter(Boolean));
}

/**
 * Claims a slot, so only one server sends its digest. Returns false when this
 * slot or a later one was already claimed.
 */
export async function claimDigestSlot(slot: Date, database: DbExecutor = db): Promise<boolean> {
	const value = slot.toISOString();
	const rows = await database
		.insert(siteSettings)
		.values({ key: REVIEW_DIGEST_SETTING_KEY, value })
		.onConflictDoUpdate({
			target: siteSettings.key,
			set: { value },
			// ISO strings in UTC sort in time order.
			setWhere: sql`${siteSettings.value} < ${value}`
		})
		.returning({ value: siteSettings.value });
	return rows.length > 0;
}

/** Gives a slot back after a failed send, unless another server moved past it. */
export async function releaseDigestSlot(
	slot: Date,
	previous: string | null,
	database: DbExecutor = db
): Promise<void> {
	const value = slot.toISOString();
	const claimed = and(
		eq(siteSettings.key, REVIEW_DIGEST_SETTING_KEY),
		eq(siteSettings.value, value)
	);
	if (previous) {
		await database.update(siteSettings).set({ value: previous }).where(claimed);
	} else {
		await database.delete(siteSettings).where(claimed);
	}
}

export type DigestMailer = (message: {
	to: string;
	subject: string;
	html: string;
	text: string;
}) => Promise<void>;

/** Sends this week's digest if it is due and no other server has sent it. */
export async function sendReviewDigestIfDue(
	options: {
		now?: Date;
		database?: DbExecutor;
		send?: DigestMailer;
		origin?: string;
	} = {}
): Promise<DigestOutcome> {
	if (!digestEnabled()) return { status: 'disabled' };

	const database = options.database ?? db;
	const slot = digestSlot(options.now ?? new Date());
	const slotIso = slot.toISOString();

	const [current] = await database
		.select({ value: siteSettings.value })
		.from(siteSettings)
		.where(eq(siteSettings.key, REVIEW_DIGEST_SETTING_KEY))
		.limit(1);
	const previous = current?.value ?? null;
	if (previous && previous >= slotIso) return { status: 'not_due' };
	if (!(await claimDigestSlot(slot, database))) return { status: 'claimed_elsewhere' };

	try {
		const digest = await buildReviewDigest(slot, database);
		if (!digestHasContent(digest)) return { status: 'nothing_to_report', slot: slotIso };

		const recipients = await digestRecipients(database);
		if (recipients.length === 0) return { status: 'no_recipients', slot: slotIso };

		const origin = options.origin ?? resolveRuntimeOrigin() ?? 'https://knowledgebasket.org';
		const message = renderReviewDigest(digest, origin);
		const send = options.send ?? (await loadMailer());

		let failed = 0;
		for (const to of recipients) {
			try {
				await send({ to, ...message });
			} catch (error) {
				failed += 1;
				console.error('[review-digest] could not send to a recipient', error);
			}
		}
		if (failed === recipients.length) {
			await releaseDigestSlot(slot, previous, database);
			return { status: 'failed', slot: slotIso, recipients: recipients.length };
		}
		return { status: 'sent', slot: slotIso, recipients: recipients.length, failed };
	} catch (error) {
		await releaseDigestSlot(slot, previous, database).catch(() => {});
		throw error;
	}
}

function digestEnabled() {
	return process.env.REVIEW_DIGEST?.trim().toLowerCase() === 'on';
}

const CHECK_INTERVAL_MS = 15 * 60 * 1000;
const FIRST_CHECK_DELAY_MS = 60 * 1000;
let digestTimer: ReturnType<typeof setInterval> | null = null;

async function runScheduledCheck() {
	try {
		const outcome = await sendReviewDigestIfDue();
		if (outcome.status === 'sent' || outcome.status === 'failed') {
			console.info(`[review-digest] ${JSON.stringify(outcome)}`);
		}
	} catch (error) {
		console.error('[review-digest] check failed', error);
	}
}

/** Start the in-process check: shortly after boot, then every 15 minutes. */
export function startReviewDigestSchedule(): void {
	if (digestTimer || !digestEnabled()) return;
	const first = setTimeout(runScheduledCheck, FIRST_CHECK_DELAY_MS);
	first.unref?.();
	digestTimer = setInterval(runScheduledCheck, CHECK_INTERVAL_MS);
	digestTimer.unref?.();
}

async function loadMailer(): Promise<DigestMailer> {
	const { sendMail } = await import('$lib/server/email');
	return sendMail;
}

function candidateTitle(normalizedData: unknown): string {
	if (normalizedData && typeof normalizedData === 'object') {
		const data = normalizedData as Record<string, unknown>;
		for (const key of ['title', 'name']) {
			const value = data[key];
			if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 200);
		}
	}
	return 'Untitled item';
}

function flagLabels(qualityFlags: unknown): string[] {
	if (!Array.isArray(qualityFlags)) return [];
	const labels = new Set<string>();
	for (const entry of qualityFlags) {
		const code = entry && typeof entry === 'object' ? (entry as { code?: unknown }).code : null;
		if (typeof code === 'string' && FLAG_LABELS[code]) labels.add(FLAG_LABELS[code]);
	}
	return [...labels];
}

function coilBreakdown(byCoil: Record<string, number>) {
	return Object.entries(byCoil)
		.filter(([, total]) => total > 0)
		.sort(([a], [b]) => (COIL_LABELS[a] ?? a).localeCompare(COIL_LABELS[b] ?? b))
		.map(([coil, total]) => `${COIL_LABELS[coil] ?? coil} ${total}`)
		.join(', ');
}

function ageLabel(since: Date, now: Date) {
	const days = Math.floor((now.getTime() - since.getTime()) / DAY_MS);
	if (days < 1) return 'under a day';
	if (days < 14) return plural(days, 'day');
	return plural(Math.floor(days / 7), 'week');
}

function formatDate(date: Date) {
	return new Intl.DateTimeFormat('en-CA', {
		timeZone: SITE_TIME_ZONE,
		year: 'numeric',
		month: 'long',
		day: 'numeric'
	}).format(date);
}

function plural(value: number, noun: string) {
	return `${value} ${noun}${value === 1 ? '' : 's'}`;
}

function unique(values: string[]) {
	const seen = new Set<string>();
	return values.filter((value) => {
		const key = value.toLowerCase();
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

function escapeHtml(value: string) {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}
