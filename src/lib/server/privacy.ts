import { and, desc, eq, or, sql, getTableColumns } from 'drizzle-orm';
import { db, type DbExecutor } from '$lib/server/db';
import { claimAccountAddress, invitesTo } from '$lib/server/invite-address';
import {
	account,
	bookmarks,
	events,
	funding,
	jobInterests,
	jobs,
	notificationPreferences,
	notifications,
	organizationClaimRequests,
	organizationInvites,
	orgFollows,
	personalCalendarFeeds,
	privacyRequests,
	redPagesBusinesses,
	session,
	toolboxResources,
	user,
	userOrgMemberships,
	verification
} from '$lib/server/db/schema';
import {
	assertAccountLifecycleSchemaHealthy,
	assertPrivacyRequestsSchemaHealthy
} from '$lib/server/privacy-schema';
import { fundingStatusNow, jobStatusNow } from '$lib/server/content-expiry';
import { serializeError } from '$lib/server/observability';
import { deleteAllOwnedAvatars, deleteOwnedAvatar } from '$lib/server/avatar-storage';

export const PRIVACY_REQUEST_TYPES = [
	'export_data',
	'delete_account',
	'correct_content',
	'remove_content',
	'opt_out_marketing'
] as const;

export const PRIVACY_REQUEST_STATUSES = [
	'submitted',
	'in_review',
	'fulfilled',
	'declined'
] as const;

export type PrivacyRequestType = (typeof PRIVACY_REQUEST_TYPES)[number];
export type PrivacyRequestStatus = (typeof PRIVACY_REQUEST_STATUSES)[number];

type CreatePrivacyRequestInput = {
	userId: string;
	requestType: PrivacyRequestType;
	subject?: string;
	details?: Record<string, unknown>;
	status?: PrivacyRequestStatus;
	resolutionNotes?: string;
	fulfilledAt?: Date | null;
};

const recentLimit = 8;

async function safePrivacyQuery<T, F>(
	label: string,
	query: Promise<T>,
	fallback: F
): Promise<T | F> {
	try {
		return await query;
	} catch (error) {
		// Raw drizzle errors carry the query parameters (user IDs, emails, tokens).
		console.warn(
			`[privacy] ${label} query failed (run pnpm db:push if compliance tables are missing):`,
			JSON.stringify(serializeError(error))
		);
		return fallback;
	}
}

function redactSubmissionAdminNotes(column: unknown) {
	return sql<
		string | null
	>`nullif(trim(regexp_replace(coalesce(${column}, ''), '^Public submission contact[\\s\\S]*?(\\n\\n|$)', '', 'g')), '')`;
}

export function buildDeletedEmail(userId: string): string {
	return `deleted+${userId}@knowledgebasket.invalid`;
}

export async function createPrivacyRequest(
	input: CreatePrivacyRequestInput,
	database: DbExecutor = db
) {
	await assertPrivacyRequestsSchemaHealthy();

	const [created] = await database
		.insert(privacyRequests)
		.values({
			userId: input.userId,
			requestType: input.requestType,
			subject: input.subject ?? null,
			details: input.details ?? {},
			status: input.status ?? 'submitted',
			resolutionNotes: input.resolutionNotes ?? null,
			fulfilledAt: input.fulfilledAt ?? null
		})
		.returning();

	return created;
}

export async function getPrivacyDashboard(userId: string) {
	// A failed read must not look like an account with nothing in it. Only the request log may be
	// missing (older databases); the page then says it couldn't be loaded.
	const total = sql<number>`count(*) over ()`.mapWith(Number);
	const [userRecord, requestRows, eventRows, fundingRows, jobRows, redPagesRows, toolboxRows] =
		await Promise.all([
			db
				.select({
					id: user.id,
					name: user.name,
					email: user.email,
					role: user.role,
					newsletterOptIn: user.newsletterOptIn,
					createdAt: user.createdAt
				})
				.from(user)
				.where(eq(user.id, userId))
				.limit(1),
			safePrivacyQuery(
				'privacy requests',
				db
					.select({
						id: privacyRequests.id,
						requestType: privacyRequests.requestType,
						status: privacyRequests.status,
						subject: privacyRequests.subject,
						resolutionNotes: privacyRequests.resolutionNotes,
						requestedAt: privacyRequests.requestedAt
					})
					.from(privacyRequests)
					.where(eq(privacyRequests.userId, userId))
					.orderBy(desc(privacyRequests.requestedAt))
					.limit(20),
				null
			),

			db
				.select({
					id: events.id,
					total,
					title: events.title,
					status: events.status,
					createdAt: events.createdAt
				})
				.from(events)
				.where(eq(events.submittedById, userId))
				.orderBy(desc(events.createdAt), desc(events.id))
				.limit(recentLimit),

			db
				.select({
					id: funding.id,
					total,
					title: funding.title,
					status: fundingStatusNow,
					createdAt: funding.createdAt
				})
				.from(funding)
				.where(eq(funding.submittedById, userId))
				.orderBy(desc(funding.createdAt), desc(funding.id))
				.limit(recentLimit),

			db
				.select({
					id: jobs.id,
					total,
					title: jobs.title,
					status: jobStatusNow,
					createdAt: jobs.createdAt
				})
				.from(jobs)
				.where(eq(jobs.submittedById, userId))
				.orderBy(desc(jobs.createdAt), desc(jobs.id))
				.limit(recentLimit),

			db
				.select({
					id: redPagesBusinesses.id,
					total,
					title: redPagesBusinesses.name,
					status: redPagesBusinesses.status,
					createdAt: redPagesBusinesses.createdAt
				})
				.from(redPagesBusinesses)
				.where(eq(redPagesBusinesses.submittedById, userId))
				.orderBy(desc(redPagesBusinesses.createdAt), desc(redPagesBusinesses.id))
				.limit(recentLimit),

			db
				.select({
					id: toolboxResources.id,
					total,
					title: toolboxResources.title,
					status: toolboxResources.status,
					createdAt: toolboxResources.createdAt
				})
				.from(toolboxResources)
				.where(eq(toolboxResources.submittedById, userId))
				.orderBy(desc(toolboxResources.createdAt), desc(toolboxResources.id))
				.limit(recentLimit)
		]);

	const submissions = [
		...eventRows.map((row) => ({ ...row, coil: 'events' })),
		...fundingRows.map((row) => ({ ...row, coil: 'funding' })),
		...jobRows.map((row) => ({ ...row, coil: 'jobs' })),
		...redPagesRows.map((row) => ({ ...row, coil: 'red-pages' })),
		...toolboxRows.map((row) => ({ ...row, coil: 'toolbox' }))
	].sort((a, b) => {
		const aTs = a.createdAt?.getTime() ?? 0;
		const bTs = b.createdAt?.getTime() ?? 0;
		return bTs - aTs;
	});

	return {
		user: userRecord[0] ?? null,
		requests: requestRows,
		submissions: submissions
			.slice(0, recentLimit)
			.map(({ id, coil, title, status }) => ({ id, coil, title, status })),
		submissionCounts: {
			events: eventRows[0]?.total ?? 0,
			funding: fundingRows[0]?.total ?? 0,
			jobs: jobRows[0]?.total ?? 0,
			redPages: redPagesRows[0]?.total ?? 0,
			toolbox: toolboxRows[0]?.total ?? 0
		}
	};
}

/** Staff notes and reviewer identity stay out of the submitter's own export. */
function withoutStaffFields<T extends { adminNotes: unknown; reviewedById: unknown }>(rows: T[]) {
	return rows.map(({ adminNotes: _adminNotes, reviewedById: _reviewedById, ...row }) => row);
}

export async function exportUserPrivacyBundle(userId: string) {
	// A failed read must fail the export: an empty file is not the member's data.
	// Only the privacy request log may be missing (older databases).
	const userRows = await db.select().from(user).where(eq(user.id, userId)).limit(1);
	const currentUser = userRows[0] ?? null;

	const [
		sessionRows,
		accountRows,
		verificationRows,
		requestRows,
		eventRows,
		fundingRows,
		jobRows,
		redPagesRows,
		toolboxRows,
		savedItems,
		followedOrganizations,
		jobInterestRows,
		organizationMemberships,
		notificationRows,
		notificationPreferenceRows
	] = await Promise.all([
		db
			.select({
				createdAt: session.createdAt,
				updatedAt: session.updatedAt,
				expiresAt: session.expiresAt,
				ipAddress: session.ipAddress,
				userAgent: session.userAgent
			})
			.from(session)
			.where(eq(session.userId, userId)),
		db
			.select({
				providerId: account.providerId,
				scope: account.scope,
				createdAt: account.createdAt,
				updatedAt: account.updatedAt
			})
			.from(account)
			.where(eq(account.userId, userId)),
		currentUser
			? db
					.select({
						identifier: verification.identifier,
						expiresAt: verification.expiresAt,
						createdAt: verification.createdAt
					})
					.from(verification)
					.where(
						or(
							eq(verification.identifier, currentUser.email),
							eq(verification.value, currentUser.email)
						)
					)
			: Promise.resolve([]),
		safePrivacyQuery(
			'export privacy requests',
			db
				.select({
					...getTableColumns(privacyRequests),
					details: sql`${privacyRequests.details} - 'reviewedById'`
				})
				.from(privacyRequests)
				.where(eq(privacyRequests.userId, userId))
				.orderBy(desc(privacyRequests.requestedAt)),
			[]
		),
		db.select().from(events).where(eq(events.submittedById, userId)),
		db.select().from(funding).where(eq(funding.submittedById, userId)),
		db.select().from(jobs).where(eq(jobs.submittedById, userId)),
		db.select().from(redPagesBusinesses).where(eq(redPagesBusinesses.submittedById, userId)),
		db.select().from(toolboxResources).where(eq(toolboxResources.submittedById, userId)),
		db
			.select({
				itemType: bookmarks.itemType,
				itemId: bookmarks.itemId,
				createdAt: bookmarks.createdAt
			})
			.from(bookmarks)
			.where(eq(bookmarks.userId, userId)),
		db
			.select({ organizationId: orgFollows.organizationId, createdAt: orgFollows.createdAt })
			.from(orgFollows)
			.where(eq(orgFollows.userId, userId)),
		db
			.select({ jobId: jobInterests.jobId, createdAt: jobInterests.createdAt })
			.from(jobInterests)
			.where(eq(jobInterests.userId, userId)),
		db
			.select({
				organizationId: userOrgMemberships.organizationId,
				role: userOrgMemberships.role,
				status: userOrgMemberships.status,
				acceptedAt: userOrgMemberships.acceptedAt,
				revokedAt: userOrgMemberships.revokedAt,
				createdAt: userOrgMemberships.createdAt
			})
			.from(userOrgMemberships)
			.where(eq(userOrgMemberships.userId, userId)),
		db
			.select({
				type: notifications.type,
				title: notifications.title,
				message: notifications.message,
				link: notifications.link,
				read: notifications.read,
				createdAt: notifications.createdAt
			})
			.from(notifications)
			.where(eq(notifications.userId, userId)),
		db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, userId))
	]);

	return {
		exportedAt: new Date().toISOString(),
		user: currentUser,
		sessions: sessionRows,
		accounts: accountRows,
		verifications: verificationRows,
		privacyRequests: requestRows,
		submissions: {
			events: withoutStaffFields(eventRows),
			funding: withoutStaffFields(fundingRows),
			jobs: withoutStaffFields(jobRows),
			redPages: withoutStaffFields(redPagesRows),
			toolbox: withoutStaffFields(toolboxRows)
		},
		savedItems,
		followedOrganizations,
		jobInterests: jobInterestRows,
		organizationMemberships,
		notifications: notificationRows,
		notificationPreferences: notificationPreferenceRows.at(0) ?? null
	};
}

const pendingErasure = sql`${privacyRequests.requestType} = 'delete_account' and ${privacyRequests.status} = 'in_review' and ${privacyRequests.details} ? 'pendingStorage'`;

/**
 * Removes the stored files of a deleted account, then marks its request fulfilled. Until every
 * copy is gone the request stays in review with `pendingStorage` set, so a retry can finish it.
 * It is marked fulfilled only if `pendingStorage` is still what this run read: a requeue during
 * the run (a file that landed after the scan) changes it, and the request stays queued.
 * Returns whether the request is now fulfilled.
 */
export async function finishAccountErasure(requestId: string) {
	const [pending] = await db
		.select({ userId: privacyRequests.userId, details: privacyRequests.details })
		.from(privacyRequests)
		.where(and(eq(privacyRequests.id, requestId), pendingErasure))
		.limit(1);
	if (!pending?.userId) return false;
	const storage = (pending.details as { pendingStorage?: { imageUrl?: string | null } })
		.pendingStorage;
	const unchanged = sql`${privacyRequests.details} -> 'pendingStorage' = ${JSON.stringify(storage ?? null)}::jsonb`;
	try {
		await deleteOwnedAvatar(pending.userId, storage?.imageUrl ?? null);
		await deleteAllOwnedAvatars(pending.userId);
	} catch (error) {
		console.warn('[privacy] account file erasure failed:', JSON.stringify(serializeError(error)));
		return false;
	}
	const [done] = await db
		.update(privacyRequests)
		.set({
			status: 'fulfilled',
			subject: 'Account deletion completed',
			resolutionNotes: 'Account anonymized, login credentials and uploaded files removed.',
			details: sql`(${privacyRequests.details} - 'pendingStorage') || jsonb_build_object('filesRemovedAt', now())`,
			fulfilledAt: new Date()
		})
		.where(and(eq(privacyRequests.id, requestId), pendingErasure, unchanged))
		.returning({ id: privacyRequests.id });
	return Boolean(done);
}

/**
 * Puts a deleted account's erasure back in the retry queue: a file it uploaded after the erasure
 * scan may be left. Its earlier `pendingStorage` entry, if any, is kept, with a fresh `requeue`
 * mark so a run already in progress cannot mark it fulfilled; the retry removes every file with
 * the account's owner tag. Pass the transaction that found the account erased, so the requeue
 * is recorded with that check. Returns the requeued request's id, or null if there is none.
 */
export async function requeueAccountErasure(
	userId: string,
	executor: Pick<typeof db, 'select' | 'update'> = db
) {
	const [latest] = await executor
		.select({ id: privacyRequests.id })
		.from(privacyRequests)
		.where(
			and(eq(privacyRequests.userId, userId), eq(privacyRequests.requestType, 'delete_account'))
		)
		.orderBy(desc(privacyRequests.requestedAt))
		.limit(1);
	if (!latest) return null;
	await executor
		.update(privacyRequests)
		.set({
			status: 'in_review',
			subject: 'Account deletion: removing uploaded files',
			resolutionNotes: null,
			fulfilledAt: null,
			details: sql`(${privacyRequests.details} - 'filesRemovedAt') || jsonb_build_object('pendingStorage', coalesce(${privacyRequests.details} -> 'pendingStorage', '{}'::jsonb) || jsonb_build_object('requeue', gen_random_uuid()))`
		})
		.where(eq(privacyRequests.id, latest.id));
	return latest.id;
}

export function countPendingAccountErasures() {
	return db.$count(privacyRequests, pendingErasure);
}

/** Retries the oldest account deletions whose files are not yet removed. Returns how many remain. */
export async function retryPendingAccountErasures() {
	const rows = await db
		.select({ id: privacyRequests.id })
		.from(privacyRequests)
		.where(pendingErasure)
		.orderBy(privacyRequests.requestedAt)
		.limit(25);
	for (const row of rows) await finishAccountErasure(row.id);
	return countPendingAccountErasures();
}

export async function deleteUserAccount(userId: string) {
	await assertAccountLifecycleSchemaHealthy();

	// One transaction, so a failure cannot leave a half-deleted account. The address is locked
	// and read inside it, so the invites removed are the ones to the address actually released.
	const request = await db.transaction(async (tx) => {
		const existingUser = await claimAccountAddress(tx, userId);
		if (!existingUser) {
			throw new Error('User not found');
		}

		const request = await createPrivacyRequest(
			{
				userId,
				requestType: 'delete_account',
				subject: 'Account deletion: removing uploaded files',
				status: 'in_review',
				details: {
					completedBy: 'self-serve',
					// Kept until finishAccountErasure removes the files; the user row no longer has it.
					pendingStorage: { imageUrl: existingUser.image }
				},
				resolutionNotes:
					'Account anonymized and active login credentials removed. Uploaded files are being removed.'
			},
			tx
		);

		await Promise.all([
			tx
				.update(events)
				.set({
					contactName: null,
					contactEmail: null,
					contactPhone: null,
					adminNotes: redactSubmissionAdminNotes(events.adminNotes)
				})
				.where(eq(events.submittedById, userId)),
			tx
				.update(funding)
				.set({ adminNotes: redactSubmissionAdminNotes(funding.adminNotes) })
				.where(eq(funding.submittedById, userId)),
			tx
				.update(jobs)
				.set({ adminNotes: redactSubmissionAdminNotes(jobs.adminNotes) })
				.where(eq(jobs.submittedById, userId)),
			tx
				.update(redPagesBusinesses)
				.set({ adminNotes: redactSubmissionAdminNotes(redPagesBusinesses.adminNotes) })
				.where(eq(redPagesBusinesses.submittedById, userId)),
			tx
				.update(toolboxResources)
				.set({ adminNotes: redactSubmissionAdminNotes(toolboxResources.adminNotes) })
				.where(eq(toolboxResources.submittedById, userId))
		]);

		await Promise.all([
			tx.delete(session).where(eq(session.userId, userId)),
			tx.delete(account).where(eq(account.userId, userId)),
			tx.delete(verification).where(
				or(
					eq(verification.identifier, existingUser.email),
					eq(verification.value, existingUser.email),
					// Reset links: identifier `reset-password:<token>`, value = user ID.
					eq(verification.value, userId)
				)
			),
			tx.delete(notificationPreferences).where(eq(notificationPreferences.userId, userId)),
			tx.delete(notifications).where(eq(notifications.userId, userId)),
			tx.delete(bookmarks).where(eq(bookmarks.userId, userId)),
			tx.delete(personalCalendarFeeds).where(eq(personalCalendarFeeds.userId, userId)),
			tx.delete(orgFollows).where(eq(orgFollows.userId, userId)),
			tx
				.delete(organizationClaimRequests)
				.where(eq(organizationClaimRequests.requesterUserId, userId)),
			tx
				.delete(organizationInvites)
				.where(or(invitesTo(existingUser.email), eq(organizationInvites.inviteeUserId, userId))),
			tx.delete(userOrgMemberships).where(eq(userOrgMemberships.userId, userId)),
			tx.delete(jobInterests).where(eq(jobInterests.userId, userId))
		]);

		await tx
			.update(user)
			.set({
				name: 'Deleted User',
				email: buildDeletedEmail(userId),
				emailVerified: false,
				image: null,
				role: 'contributor',
				bio: null,
				avatarUrl: null,
				tribalAffiliation: null,
				location: null,
				newsletterOptIn: false
			})
			.where(eq(user.id, userId));

		return request;
	});

	// A storage failure leaves the request in review; retryPendingAccountErasures finishes it.
	if (await finishAccountErasure(request.id)) {
		const [fulfilled] = await db
			.select()
			.from(privacyRequests)
			.where(eq(privacyRequests.id, request.id));
		return fulfilled;
	}
	return request;
}

export async function createContentPrivacyRequest(args: {
	userId: string;
	requestType: Extract<
		PrivacyRequestType,
		'correct_content' | 'remove_content' | 'opt_out_marketing'
	>;
	subject: string;
	message: string;
	contentUrl?: string;
}) {
	return createPrivacyRequest({
		userId: args.userId,
		requestType: args.requestType,
		subject: args.subject,
		details: {
			message: args.message,
			contentUrl: args.contentUrl ?? null
		}
	});
}
