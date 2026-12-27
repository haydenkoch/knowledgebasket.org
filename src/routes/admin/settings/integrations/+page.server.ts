import type { PageServerLoad } from './$types';
import { env } from '$env/dynamic/private';
import { env as publicEnv } from '$env/dynamic/public';
import {
	POSTHOG_DEFAULT_HOST,
	POSTHOG_EVENT_CATALOG,
	POSTHOG_GUARDS,
	POSTHOG_IDENTIFIED_PERSON_PROPERTIES,
	POSTHOG_MARKETING_SIGNALS
} from '$lib/insights/catalog';
import { siteAdminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = siteAdminLoad(async ({ platform }) => {
	const mapboxConfigured = !!(env.MAPBOX_ACCESS_TOKEN ?? env.MAPBOX_TOKEN);
	const posthogConfigured = !!publicEnv.PUBLIC_POSTHOG_KEY?.trim();
	const posthogHost = publicEnv.PUBLIC_POSTHOG_HOST?.trim() || POSTHOG_DEFAULT_HOST;
	return {
		mapboxConfigured,
		posthogConfigured,
		posthogHost,
		posthogGuards: POSTHOG_GUARDS,
		posthogIdentifiedPersonProperties: POSTHOG_IDENTIFIED_PERSON_PROPERTIES,
		posthogMarketingSignals: POSTHOG_MARKETING_SIGNALS,
		posthogEventCatalog: POSTHOG_EVENT_CATALOG,
		emailConfigured: Boolean(platform?.env.EMAIL && env.EMAIL_FROM?.trim()),
		emailFrom: env.EMAIL_FROM?.trim() || null
	};
});
