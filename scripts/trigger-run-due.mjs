#!/usr/bin/env node
// Trigger one scheduled source-ops pass. Run by the Railway cron service
// (see railway.cron.toml). Uses only Node built-ins, so it needs no install.
//
// Env:
//   SOURCE_OPS_URL     Base URL of the app, e.g. https://knowledgebasket.org
//                      (falls back to ORIGIN).
//   SOURCE_OPS_SECRET  Shared secret sent as x-source-ops-secret.
//
// Exit codes: 0 when the pass ran or another pass was already running,
// 1 on any other failure (including every source failing or the expiry sweep
// erroring), so Railway marks the cron run as failed.

import http from 'node:http';
import https from 'node:https';

const baseUrl = (process.env.SOURCE_OPS_URL || process.env.ORIGIN || '').trim().replace(/\/+$/, '');
const secret = (process.env.SOURCE_OPS_SECRET || '').trim();

if (!baseUrl || !secret) {
	console.error('Set SOURCE_OPS_URL (or ORIGIN) and SOURCE_OPS_SECRET.');
	process.exit(1);
}

// The secret travels in a header, so refuse plain http except to this machine.
const target = new URL(`${baseUrl}/api/source-ops/run-due`);
const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
if (target.protocol !== 'https:' && !isLoopback) {
	console.error(`Refusing to send SOURCE_OPS_SECRET over ${target.protocol} to ${target.host}.`);
	process.exit(1);
}

// The server answers only after the pass finishes. It stops starting new
// sources after 10 minutes; allow the last one to finish. Built-in fetch
// would give up after 5 minutes waiting for response headers, so this uses
// node:http, whose only limit is the idle timeout set here.
const TIMEOUT_MS = 15 * 60 * 1000;

function post(url) {
	return new Promise((resolve, reject) => {
		const client = url.protocol === 'https:' ? https : http;
		const request = client.request(
			url,
			{ method: 'POST', headers: { 'x-source-ops-secret': secret, 'content-length': 0 } },
			(response) => {
				let text = '';
				response.setEncoding('utf8');
				response.on('data', (chunk) => (text += chunk));
				response.on('end', () => resolve({ status: response.statusCode ?? 0, text }));
				response.on('error', reject);
			}
		);
		request.setTimeout(TIMEOUT_MS, () =>
			request.destroy(new Error(`no response after ${TIMEOUT_MS / 60000} minutes`))
		);
		request.on('error', reject);
		request.end();
	});
}

try {
	const { status, text } = await post(target);
	let body = null;
	try {
		body = JSON.parse(text);
	} catch {
		// Leave body null; the status decides the outcome.
	}

	if (status === 409 && body?.lockRefused === true) {
		console.log('Skipped: another source-ops pass is already running.');
		process.exit(0);
	}
	if (status < 200 || status >= 300 || !body?.ok) {
		console.error(`run-due failed with HTTP ${status}: ${body?.error ?? 'no error message'}`);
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

	const allFailed = body.totalProcessed > 0 && body.totalFailed === body.totalProcessed;
	if (allFailed || body.expiry?.error) {
		console.error(
			allFailed ? 'run-due: every processed source failed.' : `run-due: ${body.expiry.error}`
		);
		process.exit(1);
	}
} catch (error) {
	console.error(
		`run-due request failed: ${error instanceof Error ? error.message : String(error)}`
	);
	process.exit(1);
}
