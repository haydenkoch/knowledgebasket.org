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

/**
 * Fields the editor says the public never sees, by kind. Event contacts come from
 * the submitter. The funding page shows the contact's email, so that one stays.
 */
export const INTERNAL_FIELDS_BY_KIND: Record<string, readonly string[]> = {
	events: ['contactEmail', 'contactName', 'contactPhone'],
	funding: ['contactName', 'contactPhone'],
	jobs: ['department', 'address', 'zip'],
	redpages: ['tribalAffiliations', 'ownershipIdentity'],
	toolbox: ['categories']
};

export function toPublicItem<T extends object>(item: T): T {
	const copy = { ...item } as Record<string, unknown>;
	for (const key of INTERNAL_ITEM_FIELDS) delete copy[key];
	for (const key of INTERNAL_FIELDS_BY_KIND[String(copy.coil)] ?? []) delete copy[key];
	return copy as T;
}

/** Verification bookkeeping on organizations that only admins should see. */
export const INTERNAL_ORGANIZATION_FIELDS = ['verificationNotes', 'verifiedById'] as const;

export function toPublicOrganization<T extends object>(organization: T): T {
	const copy = { ...organization } as Record<string, unknown>;
	for (const key of INTERNAL_ORGANIZATION_FIELDS) delete copy[key];
	return copy as T;
}

/**
 * Statuses a signed-out visitor may open at a public detail URL once the item
 * has been published. A cancelled or closed item that was never published (a
 * draft or pending submission cancelled by staff) stays private.
 */
const PUBLIC_AFTER_PUBLISH_STATUSES = new Set(['cancelled', 'closed']);

/**
 * Drafts, pending and rejected items stay reachable by slug only for moderators
 * and admins, so previews keep working without exposing unreviewed submissions.
 */
export function canViewItemDetail(
	item: { status?: string | null; publishedAt?: string | Date | null },
	user: App.Locals['user'] | null | undefined
): boolean {
	if (hasPrivilegedUser(user)) return true;
	const status = item.status ?? 'published';
	if (status === 'published') return true;
	return PUBLIC_AFTER_PUBLISH_STATUSES.has(status) && Boolean(item.publishedAt);
}
