import { error, fail, type Actions } from '@sveltejs/kit';
import { eq, inArray, max } from 'drizzle-orm';
import type { PageServerLoad } from './$types';
import { db } from '$lib/server/db';
import { session, user } from '$lib/server/db/auth.schema';
import { getPublicAssetBaseUrl } from '$lib/config/public-assets';
import {
	ADMIN_USERS_PAGE_SIZE,
	adminBanUser,
	adminRevokeUserSessions,
	adminSendPasswordReset,
	adminSetUserRole,
	adminUnbanUser,
	listAdminManagedUsers,
	normalizeManageableUserRole,
	toAdminUsersErrorMessage
} from '$lib/server/admin-users';
import { adminActions, adminLoad } from '$lib/server/access-control';

function requireSiteAdmin(locals: App.Locals) {
	if (!locals.user) {
		throw error(401, 'Authentication required');
	}

	if (locals.user.role !== 'admin') {
		throw error(403, 'Only site admins can manage users.');
	}

	return locals.user;
}

function parseBanDuration(value: string): number | undefined {
	const parsed = Number(value);
	if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
	return Math.floor(parsed);
}

/** People can set their own photo address, so only the site's and Google's photos load for staff. */
function trustedPhoto(image: string | null | undefined, origin: string): string | null {
	if (!image) return null;
	try {
		const photo = new URL(image, origin);
		if (
			photo.origin === origin ||
			(photo.protocol === 'https:' && photo.hostname.endsWith('.googleusercontent.com')) ||
			photo.origin === new URL(getPublicAssetBaseUrl()).origin
		)
			return photo.href;
	} catch {
		// Not an address, or this site has no asset store.
	}
	return null;
}

export const load: PageServerLoad = adminLoad(async ({ locals, url }) => {
	const currentAdmin = requireSiteAdmin(locals);
	const search = (url.searchParams.get('search') ?? url.searchParams.get('q'))?.trim() ?? '';
	const page = Number(url.searchParams.get('page') ?? '1');
	const users = await listAdminManagedUsers({
		search,
		page,
		pageSize: ADMIN_USERS_PAGE_SIZE
	});

	const people = users.users.length
		? await db
				.select({ id: user.id, image: user.image, lastSeen: max(session.updatedAt) })
				.from(user)
				.leftJoin(session, eq(session.userId, user.id))
				.where(
					inArray(
						user.id,
						users.users.map(({ id }) => id)
					)
				)
				.groupBy(user.id)
		: [];

	return {
		...users,
		users: users.users.map((entry) => {
			const person = people.find(({ id }) => id === entry.id);
			return {
				...entry,
				image: trustedPhoto(person?.image, url.origin),
				lastSeen: person?.lastSeen ?? null
			};
		}),
		currentAdminId: currentAdmin.id
	};
});

export const actions: Actions = adminActions({
	setRole: async ({ locals, request }) => {
		const admin = requireSiteAdmin(locals);
		const formData = await request.formData();
		const userId = String(formData.get('userId') ?? '').trim();
		const roleValue = String(formData.get('role') ?? '').trim();
		const role = normalizeManageableUserRole(roleValue);

		if (!userId) return fail(400, { error: 'Choose a user to update.' });
		if (!role) return fail(400, { error: 'Choose a valid role.' });
		if (userId === admin.id && role !== 'admin') {
			return fail(400, { error: 'You cannot remove your own site admin access.' });
		}

		try {
			await adminSetUserRole({
				headers: request.headers,
				userId,
				role
			});
		} catch (err) {
			return fail(400, {
				error: toAdminUsersErrorMessage(err, 'The role was not changed. Try again.')
			});
		}

		return { success: `Permissions updated to ${role}.` };
	},
	sendPasswordReset: async ({ locals, request }) => {
		requireSiteAdmin(locals);
		const formData = await request.formData();
		const email = String(formData.get('email') ?? '').trim();

		if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
			return fail(400, { error: 'Enter a valid email address to send a reset link.' });
		}

		try {
			await adminSendPasswordReset({
				email,
				redirectTo: '/auth/reset-password'
			});
		} catch (err) {
			return fail(400, {
				error: toAdminUsersErrorMessage(err, 'The password reset was not sent. Try again.')
			});
		}

		return { success: `Password reset instructions sent to ${email}.` };
	},
	revokeSessions: async ({ locals, request }) => {
		const admin = requireSiteAdmin(locals);
		const formData = await request.formData();
		const userId = String(formData.get('userId') ?? '').trim();

		if (!userId) return fail(400, { error: 'Choose a user to sign out.' });
		if (userId === admin.id) {
			return fail(400, { error: 'Use the account settings page to manage your own sessions.' });
		}

		try {
			await adminRevokeUserSessions({
				headers: request.headers,
				userId
			});
		} catch (err) {
			return fail(400, {
				error: toAdminUsersErrorMessage(err, 'They were not signed out. Try again.')
			});
		}

		return { success: 'All active sessions were revoked for that user.' };
	},
	ban: async ({ locals, request }) => {
		const admin = requireSiteAdmin(locals);
		const formData = await request.formData();
		const userId = String(formData.get('userId') ?? '').trim();
		const reason = String(formData.get('banReason') ?? '').trim();
		const duration = parseBanDuration(String(formData.get('banDuration') ?? '').trim());

		if (!userId) return fail(400, { error: 'Choose a user to disable.' });
		if (userId === admin.id) {
			return fail(400, { error: 'You cannot disable your own account.' });
		}

		try {
			await adminBanUser({
				headers: request.headers,
				userId,
				reason,
				expiresInSeconds: duration
			});
		} catch (err) {
			return fail(400, {
				error: toAdminUsersErrorMessage(err, 'The account was not disabled. Try again.')
			});
		}

		return { success: 'User access disabled and active sessions revoked.' };
	},
	unban: async ({ locals, request }) => {
		requireSiteAdmin(locals);
		const formData = await request.formData();
		const userId = String(formData.get('userId') ?? '').trim();

		if (!userId) return fail(400, { error: 'Choose a user to restore.' });

		try {
			await adminUnbanUser({
				headers: request.headers,
				userId
			});
		} catch (err) {
			return fail(400, {
				error: toAdminUsersErrorMessage(err, 'Access was not restored. Try again.')
			});
		}

		return { success: 'User access restored.' };
	}
});
