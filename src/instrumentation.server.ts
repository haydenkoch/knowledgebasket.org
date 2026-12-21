import * as Sentry from '@sentry/sveltekit';
import { env as privateEnv } from '$env/dynamic/private';
import { env as publicEnv } from '$env/dynamic/public';
import {
	configuredBoolean,
	configuredSampleRate,
	sanitizeSentryAttributes,
	scrubPrivatePathCodes
} from '$lib/shared/sentry';

const serverDsn = privateEnv.SENTRY_DSN?.trim() || publicEnv.PUBLIC_SENTRY_DSN?.trim();

if (serverDsn) {
	Sentry.init({
		dsn: serverDsn,
		enabled:
			process.env.NODE_ENV !== 'development' || publicEnv.PUBLIC_SENTRY_ENABLE_DEV === 'true',
		environment:
			privateEnv.SENTRY_ENVIRONMENT?.trim() ||
			privateEnv.RAILWAY_ENVIRONMENT_NAME?.trim() ||
			publicEnv.PUBLIC_SENTRY_ENVIRONMENT?.trim() ||
			process.env.NODE_ENV ||
			undefined,
		release:
			privateEnv.SENTRY_RELEASE?.trim() ||
			privateEnv.RAILWAY_GIT_COMMIT_SHA?.trim() ||
			publicEnv.PUBLIC_SENTRY_RELEASE?.trim() ||
			undefined,
		sendDefaultPii: false,
		enableLogs: configuredBoolean(privateEnv.SENTRY_ENABLE_LOGS, true),
		strictTraceContinuation: true,
		tracesSampleRate: configuredSampleRate(
			privateEnv.SENTRY_TRACES_SAMPLE_RATE ?? publicEnv.PUBLIC_SENTRY_TRACES_SAMPLE_RATE,
			process.env.NODE_ENV === 'development' ? 1 : 0.1
		),
		// Invite and calendar-feed links carry a private code in the path, and a
		// failed database query repeats it, so every outgoing payload is scrubbed.
		// The scrub runs first: the clean-up after it can shorten or blank the
		// very address the scrub needs to recognise the code.
		beforeSend(event) {
			const scrubbed = scrubPrivatePathCodes(event);
			const headers = scrubbed.request?.headers;
			if (!headers || typeof headers !== 'object') return scrubbed;

			return {
				...scrubbed,
				request: {
					...scrubbed.request,
					headers: sanitizeSentryAttributes(headers as Record<string, unknown>) as Record<
						string,
						string
					>
				}
			};
		},
		beforeSendTransaction: scrubPrivatePathCodes,
		beforeSendLog(log) {
			// Unlike the hooks above, the SDK does not catch an error thrown here,
			// so a log line that cannot be cleaned is dropped, never sent as it is.
			try {
				const scrubbed = scrubPrivatePathCodes(log);
				return { ...scrubbed, attributes: sanitizeSentryAttributes(scrubbed.attributes ?? {}) };
			} catch {
				return null;
			}
		}
	});

	Sentry.setTag('runtime', 'railway');
	Sentry.setTag('service', 'site');
}
