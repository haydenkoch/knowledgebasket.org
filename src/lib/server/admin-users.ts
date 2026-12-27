import { and, desc, eq, notLike, sql } from 'drizzle-orm';
import { APIError } from 'better-auth/api';
import { auth } from '$lib/server/auth';
import { db } from '$lib/server/db';
import { user as userTable } from '$lib/server/db/auth.schema';
import { USER_ROLES, type UserRole } from '$lib/data/kb';
import { buildDeletedEmail } from '$lib/server/privacy';
import { matchesWords } from '$lib/server/search-fold';

export const ADMIN_USERS_PAGE_SIZE = 20;

export const MANAGEABLE_USER_ROLES = USER_ROLES satisfies readonly UserRole[];

export type ManageableUserRole = (typeof MANAGEABLE_USER_ROLES)[number];

type UntypedAuthApiMethod = (args: unknown) => Promise<unknown>;

function normalizePage(value: string | null | undefined): number {
	const parsed = Number(value ?? '1');
	if (!Number.isFinite(parsed) || parsed < 1) return 1;
	return Math.floor(parsed);
}

export function normalizeManageableUserRole(role: string): ManageableUserRole | null {
	return MANAGEABLE_USER_ROLES.includes(role as ManageableUserRole)
		? (role as ManageableUserRole)
		: null;
}

export function toAdminUsersErrorMessage(error: unknown, fallback: string): string {
	if (error instanceof APIError) return error.message || fallback;
	if (error instanceof Error) return error.message || fallback;
	return fallback;
}

async function callUntypedAuthApi<T>(methodName: string, args: unknown): Promise<T> {
	const method = (auth.api as Record<string, UntypedAuthApiMethod | undefined>)[methodName];
	if (!method) {
		throw new Error(`Missing auth API method: ${methodName}`);
	}

	return (await method(args)) as T;
}

export async function listAdminManagedUsers(input: {
	search: string;
	page?: number;
	pageSize?: number;
}) {
	const search = input.search.trim();
	const page = input.page ? normalizePage(String(input.page)) : 1;
	const pageSize = input.pageSize ?? ADMIN_USERS_PAGE_SIZE;
	const where = and(
		matchesWords(search, [userTable.name, userTable.email]),
		// Someone who deleted their account leaves an emptied row behind.
		notLike(userTable.email, buildDeletedEmail('%'))
	);
	const [{ total, adminCount, bannedCount }] = await db
		.select({
			total: sql<number>`count(*)::int`,
			adminCount: sql<number>`count(*) filter (where ${eq(userTable.role, 'admin')})::int`,
			bannedCount: sql<number>`count(*) filter (where ${eq(userTable.banned, true)})::int`
		})
		.from(userTable)
		.where(where);
	const totalPages = Math.max(1, Math.ceil(total / pageSize));
	const safePage = Math.min(page, totalPages);
	const offset = (safePage - 1) * pageSize;

	const users = await db
		.select({
			id: userTable.id,
			name: userTable.name,
			email: userTable.email,
			emailVerified: userTable.emailVerified,
			role: userTable.role,
			banned: userTable.banned,
			banReason: userTable.banReason,
			banExpires: userTable.banExpires,
			createdAt: userTable.createdAt,
			updatedAt: userTable.updatedAt
		})
		.from(userTable)
		.where(where)
		.orderBy(desc(userTable.createdAt), userTable.email)
		.limit(pageSize)
		.offset(offset);

	return {
		// A ban that has run out is only cleared at the next sign-in, but it is already over.
		users: users.map((user) => ({
			...user,
			banned: Boolean(user.banned && !(user.banExpires && user.banExpires <= new Date()))
		})),
		search,
		page: safePage,
		pageSize,
		total,
		totalPages,
		adminCount,
		bannedCount
	};
}

export async function adminSetUserRole(input: {
	headers: Headers;
	userId: string;
	role: ManageableUserRole;
}) {
	return callUntypedAuthApi('setRole', {
		headers: input.headers,
		body: {
			userId: input.userId,
			role: input.role
		}
	});
}

export async function adminBanUser(input: {
	headers: Headers;
	userId: string;
	reason?: string;
	expiresInSeconds?: number;
}) {
	return callUntypedAuthApi('banUser', {
		headers: input.headers,
		body: {
			userId: input.userId,
			banReason: input.reason?.trim() || undefined,
			banExpiresIn: input.expiresInSeconds
		}
	});
}

export async function adminUnbanUser(input: { headers: Headers; userId: string }) {
	return callUntypedAuthApi('unbanUser', {
		headers: input.headers,
		body: { userId: input.userId }
	});
}

export async function adminRevokeUserSessions(input: { headers: Headers; userId: string }) {
	return callUntypedAuthApi('revokeUserSessions', {
		headers: input.headers,
		body: { userId: input.userId }
	});
}

export async function adminSendPasswordReset(input: { email: string; redirectTo?: string }) {
	return callUntypedAuthApi('requestPasswordReset', {
		body: {
			email: input.email,
			redirectTo: input.redirectTo
		}
	});
}
