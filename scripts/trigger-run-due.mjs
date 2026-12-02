#!/usr/bin/env node
// Trigger one scheduled source-ops pass. Run by the Railway cron service.
//
// Env:
//   SOURCE_OPS_URL     Base URL of the app, e.g. https://knowledgebasket.org
//                      (falls back to ORIGIN).
//   SOURCE_OPS_SECRET  Shared secret sent as x-source-ops-secret.
//
// Exit codes: 0 when the pass ran or another pass was already running,
// 1 on any other failure, so Railway marks the cron run as failed.

const baseUrl = (process.env.SOURCE_OPS_URL || process.env.ORIGIN || '').trim().replace(/\/+$/, '');
const secret = (process.env.SOURCE_OPS_SECRET || '').trim();

if (!baseUrl || !secret) {
	console.error('Set SOURCE_OPS_URL (or ORIGIN) and SOURCE_OPS_SECRET.');
	process.exit(1);
}

// The server stops starting new sources after 10 minutes; allow the last one to finish.
const TIMEOUT_MS = 15 * 60 * 1000;

try {
	const response = await fetch(`${baseUrl}/api/source-ops/run-due`, {
		method: 'POST',
		headers: { 'x-source-ops-secret': secret },
		signal: AbortSignal.timeout(TIMEOUT_MS)
	});
	const body = await response.json().catch(() => null);

	if (response.status === 409) {
		console.log('Skipped: another source-ops pass is already running.');
		process.exit(0);
	}
	if (!response.ok || !body?.ok) {
		console.error(
			`run-due failed with HTTP ${response.status}: ${body?.error ?? 'no error message'}`
		);
		process.exit(1);
	}

	const summary = {
		selected: body.totalSelected,
		processed: body.totalProcessed,
		failed: body.totalFailed,
		newItems: body.totalCandidatesCreated,
		autoApproved: body.totalAutoApproved,
		deferred: body.deferredForBudget ?? 0,
		staleClosed: body.staleRunsClosed ?? 0,
		expiry: body.expiry
	};
	console.log(`run-due complete ${JSON.stringify(summary)}`);
} catch (error) {
	console.error(
		`run-due request failed: ${error instanceof Error ? error.message : String(error)}`
	);
	process.exit(1);
}
