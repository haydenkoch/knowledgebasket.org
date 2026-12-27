import { env } from '$env/dynamic/private';
import { sanitizeSentryAttributes, sanitizeSentryValue } from '$lib/shared/sentry';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
	debug: 10,
	info: 20,
	warn: 30,
	error: 40
};

function configuredLogLevel(): LogLevel {
	const level = env.LOG_LEVEL?.trim().toLowerCase();
	if (level === 'debug' || level === 'info' || level === 'warn' || level === 'error') {
		return level;
	}

	return 'info';
}

function shouldLog(level: LogLevel): boolean {
	return LOG_LEVEL_PRIORITY[level] >= LOG_LEVEL_PRIORITY[configuredLogLevel()];
}

/**
 * Error text can carry secrets: drizzle puts the query parameters (including
 * invite and calendar-feed tokens) in its message, and URLs can carry tokens in
 * the path or query string. Redact those before the console or the webhook.
 */
function redactErrorText(text: string): string {
	return text
		.replace(/params: [\s\S]*?(?=\n\s+at |$)/g, 'params: [REDACTED]')
		.replace(
			/(\/(?:org-invites|calendar\/feed|api\/auth\/reset-password)\/)[^\s/?#'"]+/g,
			'$1[REDACTED]'
		)
		.replace(/(\/[^\s?#'"]*)\?[^\s#'"]*/g, '$1?[REDACTED]');
}

export function serializeError(error: unknown) {
	if (error instanceof Error) {
		return {
			name: error.name,
			message: redactErrorText(error.message),
			stack: error.stack && redactErrorText(error.stack)
		};
	}

	return {
		message: typeof error === 'string' ? redactErrorText(error) : 'Unknown error',
		value: typeof error === 'string' ? undefined : sanitizeSentryValue(error)
	};
}

async function sendErrorWebhook(payload: Record<string, unknown>) {
	const webhookUrl = env.ERROR_WEBHOOK_URL?.trim();
	if (!webhookUrl) return;

	try {
		await fetch(webhookUrl, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json'
			},
			body: JSON.stringify(payload),
			// The error page waits on this call; a hung webhook must not hold it.
			signal: AbortSignal.timeout(5000)
		});
	} catch (webhookError) {
		console.error(
			JSON.stringify({
				timestamp: new Date().toISOString(),
				level: 'warn',
				event: 'observability.webhook_failed',
				error: serializeError(webhookError)
			})
		);
	}
}

export function logServerEvent(
	event: string,
	details: Record<string, unknown> = {},
	level: LogLevel = 'info'
) {
	if (!shouldLog(level)) return;

	const payload = {
		timestamp: new Date().toISOString(),
		level,
		event,
		...sanitizeSentryAttributes(details)
	};

	const method = level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'log';
	console[method](JSON.stringify(payload));
}

export async function captureServerError(
	event: string,
	error: unknown,
	details: Record<string, unknown> = {}
) {
	const payload = {
		timestamp: new Date().toISOString(),
		level: 'error',
		event,
		...sanitizeSentryAttributes(details),
		error: serializeError(error)
	};

	console.error(JSON.stringify(payload));

	await sendErrorWebhook(payload);
}
