import { hasPrivilegedUser } from '$lib/server/access-control';

/**
 * Moderation and submitter fields that live on content items for the admin UI.
 * Public loaders serialize whole items into page data, so these must be removed
 * before an item leaves a public getter.
 */
export const INTERNAL_ITEM_FIELDS = [
	'adminNotes',
	'rejectionReason',
	'rejectedAt',
	'reviewedById',
	'reviewedAt',
	'submittedById',
	'submitterName',
	'submitterEmail'
] as const;

export function toPublicItem<T extends object>(item: T): T {
	const copy = { ...item } as Record<string, unknown>;
	for (const key of INTERNAL_ITEM_FIELDS) delete copy[key];
	return copy as T;
}

/** Verification bookkeeping on organizations that only admins should see. */
export const INTERNAL_ORGANIZATION_FIELDS = ['verificationNotes', 'verifiedById'] as const;

export function toPublicOrganization<T extends object>(organization: T): T {
	const copy = { ...organization } as Record<string, unknown>;
	for (const key of INTERNAL_ORGANIZATION_FIELDS) delete copy[key];
	return copy as T;
}

/** Statuses a signed-out visitor may open at a public detail URL. */
const PUBLIC_DETAIL_STATUSES = new Set(['published', 'cancelled', 'closed']);

/**
 * Drafts, pending and rejected items stay reachable by slug only for moderators
 * and admins, so previews keep working without exposing unreviewed submissions.
 */
export function canViewItemDetail(
	item: { status?: string | null },
	user: App.Locals['user'] | null | undefined
): boolean {
	return PUBLIC_DETAIL_STATUSES.has(item.status ?? 'published') || hasPrivilegedUser(user);
}
