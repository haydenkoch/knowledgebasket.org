import { getRequestEvent } from '$app/server';

/** Shown on staff source pages when the ingestion Worker is paused, unbound or failing. */
export const INGESTION_UNAVAILABLE =
	'Source runs are paused: the ingestion service is not available right now. Source records and review queues still work.';

export function ingestion() {
	const service = getRequestEvent().platform?.env.INGESTION;
	if (!service) throw new Error(INGESTION_UNAVAILABLE);
	return service;
}
