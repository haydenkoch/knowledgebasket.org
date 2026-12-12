import { createHash, timingSafeEqual } from 'node:crypto';
import { env } from '$env/dynamic/private';
import { json } from '@sveltejs/kit';
import { runDueSources } from '$lib/server/ingestion/scheduler';
import { contentExpiryEnabled, sweepExpiredListings } from '$lib/server/content-expiry';
import type { RequestHandler } from './$types';
import { requirePrivilegedApiUser } from '$lib/server/access-control';
import {
	RATE_LIMIT_POLICIES,
	buildRateLimitHeaders,
	consumeRateLimit
} from '$lib/server/rate-limit';
import { captureServerError, logServerEvent } from '$lib/server/observability';

export const POST: RequestHandler = async ({ locals, request, getClientAddress, url }) => {
	const rateLimit = consumeRateLimit(
		{ request, locals, getClientAddress, url },
		RATE_LIMIT_POLICIES.privilegedOps,
		'/api/source-ops/run-due'
	);
	if (!rateLimit.allowed) {
		logServerEvent('source_ops.run_due_rate_limited', { path: '/api/source-ops/run-due' }, 'warn');
		return json(
			{ ok: false, error: 'Too many source-ops run requests' },
			{ status: 429, headers: buildRateLimitHeaders(rateLimit) }
		);
	}

	const sourceOpsSecret = env.SOURCE_OPS_SECRET?.trim();
	const headerSecret = request.headers.get('x-source-ops-secret')?.trim();
	const hasValidSecret =
		!!sourceOpsSecret && !!headerSecret && secretsMatch(headerSecret, sourceOpsSecret);

	if (!hasValidSecret) {
		requirePrivilegedApiUser(locals);
	}

	try {
		const result = await runDueSources({
			trigger: 'api',
			triggeredBy: locals.user?.id ?? null
		});

		if (result.lockRefused) {
			logServerEvent('source_ops.run_due_skipped', { reason: 'already_running' }, 'warn');
			return json(
				{ ok: false, error: 'Another source-ops run is already in progress', ...result },
				{ status: 409, headers: buildRateLimitHeaders(rateLimit) }
			);
		}

		// Close expired listings after ingestion has refreshed what is still live.
		let expiry:
			| { closedJobs: number; closedFunding: number }
			| { error: string }
			| { skipped: 'CONTENT_EXPIRY_SWEEP is not on' };
		if (!contentExpiryEnabled()) {
			expiry = { skipped: 'CONTENT_EXPIRY_SWEEP is not on' };
		} else {
			try {
				const swept = await sweepExpiredListings();
				expiry = { closedJobs: swept.jobs.length, closedFunding: swept.funding.length };
			} catch (cause) {
				await captureServerError('source_ops.expiry_sweep_failed', cause, {});
				expiry = { error: 'Expiry sweep failed' };
			}
		}

		logServerEvent('source_ops.run_due_completed', {
			totalSelected: result.totalSelected,
			totalProcessed: result.totalProcessed,
			totalCandidatesCreated: result.totalCandidatesCreated,
			totalAutoApproved: result.totalAutoApproved,
			deferredForBudget: result.deferredForBudget ?? 0,
			staleRunsClosed: result.staleRunsClosed ?? 0,
			triggeredBy: locals.user?.id ?? 'secret'
		});

		return json({ ok: true, ...result, expiry }, { headers: buildRateLimitHeaders(rateLimit) });
	} catch (cause) {
		await captureServerError('source_ops.run_due_failed', cause, {
			triggeredBy: locals.user?.id ?? 'secret'
		});
		throw cause;
	}
};

/** Compare digests so neither the length nor the content leaks through timing. */
function secretsMatch(provided: string, expected: string) {
	const digest = (value: string) => createHash('sha256').update(value).digest();
	return timingSafeEqual(digest(provided), digest(expected));
}
