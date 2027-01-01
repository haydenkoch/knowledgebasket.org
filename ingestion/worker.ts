import { WorkerEntrypoint } from 'cloudflare:workers';
import { withDatabase } from '$lib/server/db';
import { contentExpiryEnabled, sweepExpiredListings } from '$lib/server/content-expiry';
import { fetchEventsFromIcalFeed, readIcalEvents } from '$lib/server/ical-feed';
import { previewSource } from '$lib/server/ingestion/pipeline';
import {
	ingestSourceExclusive,
	runDueSources,
	runSourceNow,
	SourceBusyError
} from '$lib/server/ingestion/scheduler';
import { validateSourceConfig } from '$lib/server/ingestion/validation';
import type { SourceRecord, IngestionPreviewResult } from '$lib/server/ingestion/types';
import { sendReviewDigestIfDue } from '$lib/server/review-digest';

// Only send the candidate sample used by the admin page across the binding.
// Raw feed bodies and upstream headers stay in the private Worker.
function sample<T extends IngestionPreviewResult>(result: T) {
	return {
		...result,
		fetchResult: { ...result.fetchResult, rawContent: null, headers: {} },
		parseResult: null,
		normalizeResult: null,
		candidates: result.candidates.slice(0, 6)
	};
}

// No public fetch handler. RPC methods are called by the site's guarded admin actions.
export default class Ingestion extends WorkerEntrypoint<IngestionEnv> {
	validateSources(sources: SourceRecord[]) {
		return sources.map(validateSourceConfig);
	}

	previewCalendar(url: string) {
		return fetchEventsFromIcalFeed(url);
	}

	readCalendar(text: string) {
		return readIcalEvents(text);
	}

	previewSource(id: string) {
		return withDatabase(async () => sample(await previewSource(id)));
	}

	importSource(id: string, triggeredBy: string | null) {
		return withDatabase(async () => {
			try {
				return sample(
					await ingestSourceExclusive(id, {
						trigger: 'manual_import',
						triggeredBy,
						enableAutoApprove: true
					})
				);
			} catch (error) {
				if (error instanceof SourceBusyError) return null;
				throw error;
			}
		});
	}

	retrySource(id: string, triggeredBy: string | null) {
		return withDatabase(() => runSourceNow(id, 'admin_retry', { triggeredBy }));
	}

	runDue(triggeredBy: string | null) {
		return withDatabase(() => runDueSources({ triggeredBy }));
	}

	async scheduled() {
		await withDatabase(async () => {
			const outcomes = await Promise.allSettled([
				runDueSources({ trigger: 'cron' }).then(async (pass) => {
					if (!pass.lockRefused && contentExpiryEnabled()) await sweepExpiredListings();
				}),
				sendReviewDigestIfDue({
					send: async (message) => {
						const from = process.env.EMAIL_FROM;
						if (!from || !this.env.EMAIL) throw new Error('Review digest email is not configured');
						await this.env.EMAIL.send({ from, ...message });
					}
				})
			]);
			for (const outcome of outcomes) {
				if (outcome.status === 'rejected') throw outcome.reason;
			}
		});
	}
}
