import type { ClientInit, HandleClientError } from '@sveltejs/kit';
import * as Sentry from '@sentry/sveltekit';
import { dev } from '$app/environment';
import { env } from '$env/dynamic/public';
import {
	CONSENT_STORAGE_KEY,
	CONSENT_UPDATED_EVENT,
	getConsent,
	type ConsentRecord
} from '$lib/privacy/consent';
import { syncAnalyticsConsent } from '$lib/insights/provider.client';
import {
	currentLocation as here,
	filterSentryBreadcrumb,
	filterSentryEvent,
	scrubTelemetryValue
} from '$lib/privacy/telemetry-scrub';
import {
	configuredSampleRate,
	scrubPrivatePathCodes,
	SENTRY_CLIENT_IGNORED_ERRORS
} from '$lib/shared/sentry';

let sentryInitialized = false;

// The code scrub runs first: it needs the full address, which the filter shortens, to find
// other copies of the same code in the event.
const cleanSentryEvent = <T extends { type?: string; urls?: unknown }>(event: T) =>
	filterSentryEvent(scrubPrivatePathCodes(event), here());

function initializeSentry() {
	const dsn = env.PUBLIC_SENTRY_DSN?.trim();
	if (!dsn || sentryInitialized) return;

	Sentry.init({
		dsn,
		enabled: !dev || env.PUBLIC_SENTRY_ENABLE_DEV === 'true',
		environment: env.PUBLIC_SENTRY_ENVIRONMENT?.trim() || (dev ? 'development' : undefined),
		release: env.PUBLIC_SENTRY_RELEASE?.trim() || undefined,
		sendDefaultPii: false,
		strictTraceContinuation: true,
		tracesSampleRate: configuredSampleRate(env.PUBLIC_SENTRY_TRACES_SAMPLE_RATE, dev ? 1 : 0.1),
		// Session replay stays off: `beforeAddRecordingEvent` sees only custom events, so page
		// snapshots and their addresses (reset and invite tokens, `/orgs` pages) cannot be filtered.
		replaysSessionSampleRate: 0,
		replaysOnErrorSampleRate: 0,
		ignoreErrors: [...SENTRY_CLIENT_IGNORED_ERRORS],
		// Token pages report nothing; everything else loses query strings and tokens.
		beforeSend: cleanSentryEvent,
		beforeSendTransaction: cleanSentryEvent,
		// Page-speed spans can go out on their own, without a transaction, and cannot be dropped.
		beforeSendSpan: (span) => scrubTelemetryValue(scrubPrivatePathCodes(span)),
		beforeBreadcrumb: (breadcrumb) => filterSentryBreadcrumb(breadcrumb, here())
	});
	// Feedback events skip beforeSend, so the same filter runs as a processor.
	Sentry.addEventProcessor(cleanSentryEvent);

	sentryInitialized = true;
}

function applyAnalyticsConsent(record: ConsentRecord) {
	syncAnalyticsConsent(record.categories.analytics);

	if (!sentryInitialized) return;

	Sentry.setTag('consent.analytics', record.categories.analytics ? 'granted' : 'denied');
	Sentry.setTag('privacy.global_privacy_control', record.globalPrivacyControl ? 'true' : 'false');
}

export const init: ClientInit = () => {
	initializeSentry();
	applyAnalyticsConsent(getConsent());

	window.addEventListener(CONSENT_UPDATED_EVENT, (event) => {
		applyAnalyticsConsent((event as CustomEvent<ConsentRecord>).detail);
	});
	// A choice made in another tab arrives only as a storage change, and a tab in the background
	// or restored from the back-forward cache may have missed it: read the stored choice again.
	const resync = () => applyAnalyticsConsent(getConsent());
	window.addEventListener('storage', (event) => {
		if (event.key === null || event.key === CONSENT_STORAGE_KEY) resync();
	});
	window.addEventListener('pageshow', resync);
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') resync();
	});
};

export const handleError: HandleClientError = Sentry.handleErrorWithSentry();
