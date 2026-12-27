import { browser, dev } from '$app/environment';
import { env } from '$env/dynamic/public';
import { POSTHOG_DEFAULT_HOST } from '$lib/insights/catalog';
import { currentLocation, filterAnalyticsEvent } from '$lib/privacy/telemetry-scrub';

type AnalyticsProperties = Record<string, string | number | boolean | null | undefined>;
type AnalyticsIdentity = {
	id: string;
	properties?: AnalyticsProperties;
};
type PostHog = typeof import('posthog-js/lib/src/entrypoints/module.slim.es.js').default;

let posthog: PostHog | null = null;
let loading: Promise<PostHog | null> | null = null;
let consentGranted = false;
let identifiedUser: AnalyticsIdentity | null = null;
let personProperties: AnalyticsProperties = {};

function configuredApiKey(): string | null {
	const apiKey = env.PUBLIC_POSTHOG_KEY?.trim();
	return apiKey ? apiKey : null;
}

function configuredHost(): string {
	return env.PUBLIC_POSTHOG_HOST?.trim() || POSTHOG_DEFAULT_HOST;
}

/**
 * Downloads and starts PostHog. Only called once the visitor has allowed analytics, so it is
 * not fetched or run before that, or ever on "Essential only". Session recording is never
 * loaded: its page snapshots carry addresses (reset and invite tokens, `/orgs` pages) that
 * `before_send` cannot reach.
 */
function loadPostHog(): Promise<PostHog | null> | null {
	const apiKey = configuredApiKey();
	if (!browser || dev || !apiKey) return null;

	loading ??= import('posthog-js/lib/src/entrypoints/module.slim.es.js').then(
		({ default: client }) => {
			client.init(apiKey, {
				api_host: configuredHost(),
				defaults: '2026-01-30',
				autocapture: false,
				capture_pageview: false,
				capture_pageleave: false,
				disable_surveys: true,
				disable_web_experiments: true,
				mask_personal_data_properties: true,
				opt_out_capturing_by_default: true,
				person_profiles: 'identified_only',
				// Token pages send nothing; addresses lose their query strings and tokens.
				before_send: (event) => filterAnalyticsEvent(event, currentLocation()),
				disable_session_recording: true
			});
			posthog = client;
			return client;
		},
		() => {
			// A failed download may be retried on the next call.
			loading = null;
			return null;
		}
	);
	return loading;
}

/** Runs the call once PostHog is ready, in order, and only while analytics is still allowed. */
function withPostHog(run: (client: PostHog) => void) {
	if (!consentGranted) return;
	void loadPostHog()?.then((client) => {
		if (client && consentGranted) run(client);
	});
}

export function syncAnalyticsConsent(enabled: boolean) {
	consentGranted = enabled;

	if (!enabled) {
		posthog?.reset();
		posthog?.opt_out_capturing();
		return;
	}

	withPostHog((client) => {
		client.opt_in_capturing();
		if (!identifiedUser) return;
		client.identify(identifiedUser.id, identifiedUser.properties);
		if (Object.keys(personProperties).length > 0) client.setPersonProperties(personProperties);
	});
}

export function captureAnalyticsEvent(event: string, properties?: AnalyticsProperties) {
	withPostHog((client) => client.capture(event, properties));
}

export function identifyAnalyticsUser(id: string, properties?: AnalyticsProperties) {
	identifiedUser = { id, properties };
	withPostHog((client) => client.identify(id, properties));
}

export function updateAnalyticsPersonProperties(properties: AnalyticsProperties) {
	personProperties = {
		...personProperties,
		...properties
	};
	withPostHog((client) => client.setPersonProperties(properties));
}

export function resetAnalyticsUser() {
	identifiedUser = null;
	personProperties = {};
	posthog?.reset();
	// The reset also forgets the visitor's answer about analytics, and this runs on every page
	// refresh while signed out. Their "yes" still stands, so it is not counted as a new one.
	if (consentGranted) posthog?.opt_in_capturing({ captureEventName: false });
}
