import { and, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

/** What an editor loaded. A save applies only while the row is still like this. */
export type ExpectedRevision = { status?: string | null; updatedAt?: Date | null };

/**
 * The update guard for a content save: the status the save expects and, when the form
 * sent it, the exact revision (updated_at, to the millisecond) the editor loaded. A save
 * from a stale tab then matches no row and the caller returns 409.
 */
export function revisionGuard(
	statusColumn: AnyPgColumn | SQL,
	updatedAtColumn: AnyPgColumn,
	expected?: string | ExpectedRevision
): SQL | undefined {
	const { status, updatedAt } =
		typeof expected === 'string' ? { status: expected, updatedAt: null } : (expected ?? {});
	return and(
		status ? sql`${statusColumn} = ${status}` : undefined,
		updatedAt ? unchangedSince(updatedAtColumn, updatedAt) : undefined
	);
}

/** Matches only while the row is still the one the editor loaded. */
export const unchangedSince = (updatedAtColumn: AnyPgColumn, loaded: Date): SQL =>
	sql`date_trunc('milliseconds', ${updatedAtColumn}) = ${loaded.toISOString()}::timestamptz`;

export const savedElsewhere =
	'This was saved somewhere else first. Copy your changes before you reload.';

/** No row was saved at this time, so a guard on it matches nothing and the save gets a 409. */
const UNPROVEN = new Date(0);

/**
 * The revision an edit form loaded, from its hidden `loadedUpdatedAt` field. A form without
 * it (one left open from before the field existed) cannot show it is current, so it gets a
 * revision no row has and its save is refused.
 */
export function loadedRevision(formData: FormData): Date {
	const raw = formData.get('loadedUpdatedAt')?.toString().trim();
	const parsed = raw ? new Date(raw) : UNPROVEN;
	return Number.isNaN(parsed.getTime()) ? UNPROVEN : parsed;
}
