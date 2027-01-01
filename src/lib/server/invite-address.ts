import { and, eq, isNull, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { db } from '$lib/server/db';
import { organizationInvites, user } from '$lib/server/db/schema';

// An invite names an address, not an account. Issuing, accepting and cancelling one, and
// erasing an account, all compare addresses with `addressKey` and serialize on `lockAddress`,
// so an invite cannot outlive the account that held its address when it was sent.

type Executor = Pick<typeof db, 'select' | 'update' | 'delete' | 'execute'>;

/**
 * The one form of an address every invite comparison uses. It runs in Postgres on both sides,
 * so rows the old site stored as typed and the database's own case rules cannot make two
 * paths disagree.
 */
export function addressKey(address: SQLWrapper | string): SQL {
	return sql`lower(btrim(${address}::text))`;
}

/** Held until the transaction ends. Issuing an invite to an address waits for its release. */
export async function lockAddress(executor: Executor, address: string) {
	await executor.execute(
		sql`select pg_advisory_xact_lock(hashtext('invite-address:' || ${addressKey(address)}))`
	);
}

/** Thrown when another change to the account's address got there first. */
export class AddressMovedError extends Error {
	constructor() {
		super("This account's email changed while we were working. Please try again.");
	}
}

/**
 * Locks an account's address and its row for the rest of the transaction and returns the row,
 * or null if there is no such account. Throws `AddressMovedError` if the address changed
 * between the first read and the lock, so the caller never acts on an address it no longer holds.
 */
export async function claimAccountAddress(tx: Executor, userId: string) {
	const [seen] = await tx
		.select({ email: user.email })
		.from(user)
		.where(eq(user.id, userId))
		.limit(1);
	if (!seen) return null;
	await lockAddress(tx, seen.email);
	const [row] = await tx.select().from(user).where(eq(user.id, userId)).limit(1).for('update');
	if (!row || row.email !== seen.email) throw new AddressMovedError();
	return row;
}

/** Whether two addresses are the same under `addressKey`. */
export async function sameAddress(executor: Executor, a: string, b: string) {
	const [row] = await executor.execute<{ same: boolean }>(
		sql`select ${addressKey(a)} = ${addressKey(b)} as same`
	);
	return row?.same === true;
}

/** Matches invites sent to `address`. */
export function invitesTo(address: string) {
	return sql`${addressKey(organizationInvites.email)} = ${addressKey(address)}`;
}

/** Cancels the open invites to `address`. Call with the address locked. */
export async function revokeOpenInvitesTo(tx: Executor, address: string) {
	await tx
		.update(organizationInvites)
		.set({ revokedAt: new Date() })
		.where(
			and(
				invitesTo(address),
				isNull(organizationInvites.acceptedAt),
				isNull(organizationInvites.revokedAt)
			)
		);
}
