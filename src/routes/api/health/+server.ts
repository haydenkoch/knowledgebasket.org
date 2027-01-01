import { json } from '@sveltejs/kit';
import { sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { getObjectStorageHealth } from '$lib/server/object-storage';
import {
	getAccountLifecycleSchemaHealth,
	getPrivacyRequestsSchemaHealth
} from '$lib/server/privacy-schema';
import { getSourceHealthSummary } from '$lib/server/sources';
import { getSourceOpsSchemaHealth } from '$lib/server/source-ops-schema';
import { countDueSources } from '$lib/server/ingestion/status-queries';
import { getRuntimeConfigHealth } from '$lib/server/runtime-config';

export async function GET({ locals }) {
	const timestamp = new Date().toISOString();
	const runtimeConfig = getRuntimeConfigHealth({ enforceProduction: true });
	const canViewRuntimeDetails = locals.user?.role === 'admin' || locals.user?.role === 'moderator';

	const [
		database,
		objectStorage,
		sourceSummary,
		dueSources,
		sourceOpsSchema,
		privacyRequestsSchema,
		accountLifecycleSchema
	] = await Promise.all([
		db
			.execute(sql`select 1 as ok`)
			.then(() => ({ available: true }))
			.catch(() => ({ available: false })),
		getObjectStorageHealth(),
		getSourceHealthSummary().catch(() => ({
			total: 0,
			enabled: 0,
			quarantined: 0,
			statusCounts: {},
			healthCounts: {},
			error: 'Source health unavailable'
		})),
		countDueSources().catch(() => 0),
		getSourceOpsSchemaHealth().catch(() => ({
			ok: false,
			missing: ['canonical_records.source_snapshot'],
			message: 'Source-ops schema unavailable'
		})),
		getPrivacyRequestsSchemaHealth().catch(() => ({
			ok: false,
			missing: ['privacy_requests'],
			message: 'Privacy schema unavailable'
		})),
		getAccountLifecycleSchemaHealth().catch(() => ({
			ok: false,
			missing: [
				'privacy_requests',
				'organization_claim_requests',
				'organization_invites',
				'personal_calendar_feeds'
			],
			message: 'Account lifecycle schema unavailable'
		}))
	]);

	// Uptime checks need a failing status; the body stays generic so nothing leaks.
	if (!database.available) {
		return json({ status: 'unavailable', timestamp }, { status: 503 });
	}

	const schemaHealth = {
		ok: sourceOpsSchema.ok && privacyRequestsSchema.ok && accountLifecycleSchema.ok,
		checks: {
			sourceOps: sourceOpsSchema,
			privacyRequests: privacyRequestsSchema,
			accountLifecycle: accountLifecycleSchema
		}
	};

	const status =
		database.available && runtimeConfig.ok && schemaHealth.ok && objectStorage.available
			? 'ok'
			: 'degraded';

	return json({
		status,
		timestamp,
		services: {
			database,
			search: {
				provider: 'postgres',
				available: database.available,
				state: database.available ? 'ready' : 'offline'
			},
			objectStorage,
			configuration: canViewRuntimeDetails ? runtimeConfig : { ok: runtimeConfig.ok },
			schema: schemaHealth,
			sourceOps: {
				totalSources: sourceSummary.total,
				enabledSources: sourceSummary.enabled,
				quarantinedSources: sourceSummary.quarantined,
				dueSources,
				healthCounts: sourceSummary.healthCounts,
				...('error' in sourceSummary ? { error: sourceSummary.error } : {})
			}
		}
	});
}
