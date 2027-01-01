import { sql } from 'drizzle-orm';
import { db, withDatabase } from '$lib/server/db';
import { hasPrivilegedUser } from '$lib/server/access-control';
import { getPublicAssetBaseUrl } from '$lib/config/public-assets';
import {
	isPublicKey,
	policyHostMatcher,
	PUBLIC_MEDIA_PREFIXES
} from '../../../scripts/lib/media-policy.mjs';

// The rule itself (which fields of which records may publish a file) lives in
// scripts/lib/media-policy.mjs, shared with the copy back to the old site's bucket.
export { PUBLIC_MEDIA_PREFIXES };

export type MediaAudience = 'public' | 'staff';

// Files anyone may read, and their PDF previews, sit in browser and edge caches for this long, so
// a busy listing page reaches Postgres about once per file per five minutes. The price: after a
// listing is taken down, its files can stay reachable for up to this long. Lower it to shorten
// that window.
export const PUBLIC_EDGE_SECONDS = 300;

function assetBaseUrl(): string | null {
	try {
		return getPublicAssetBaseUrl();
	} catch {
		// No asset base configured (tests, scripts): site paths and the site's own host still count.
		return null;
	}
}

/** Runs a policy query with the search forms bound as `$1`, the only parameter it uses. */
async function fetchCandidateRows(query: string, forms: string[]) {
	const array = sql`array[${sql.join(
		forms.map((form) => sql`${form}`),
		sql`, `
	)}]`;
	const parts = query.split('$1');
	return db.execute<{ source: string; row: Record<string, unknown> }>(
		sql.join(
			parts.map((part) => sql.raw(part)),
			array
		)
	);
}

/**
 * Whether a typed media field of a publicly visible record of the right kind links to exactly
 * this key (scripts/lib/media-policy.mjs).
 */
export async function isPublishedMedia(key: string, siteOrigin: string): Promise<boolean> {
	return isPublicKey(
		key,
		fetchCandidateRows,
		policyHostMatcher({ assetBaseUrl: assetBaseUrl(), siteOrigin })
	);
}

/**
 * Who may read a stored file: anyone when the shared policy makes it public, moderators and
 * admins when it belongs to something unpublished (a pending submission, a hidden or rejected
 * listing, a banned user's avatar, a link typed only into plain text), nobody otherwise.
 */
export async function mediaAudience(
	key: string,
	headers: Headers,
	siteOrigin: string
): Promise<MediaAudience | null> {
	if (PUBLIC_MEDIA_PREFIXES.some((prefix) => key.startsWith(prefix))) return 'public';
	return withDatabase(async () => {
		if (await isPublishedMedia(key, siteOrigin)) return 'public';
		const { auth } = await import('$lib/server/auth');
		const session = await auth.api.getSession({ headers });
		return hasPrivilegedUser(session?.user as App.Locals['user']) ? 'staff' : null;
	});
}
