import { fail, type Actions } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import type { PageServerLoad } from './$types';
import { requireAuthenticatedUser } from '$lib/server/access-control';
import { getAccountDashboard } from '$lib/server/account';
import { db } from '$lib/server/db';
import { user as userTable } from '$lib/server/db/auth.schema';
import { deleteOwnedAvatar, uploadAvatar } from '$lib/server/avatar-storage';
import { serializeError } from '$lib/server/observability';
import {
	buildDeletedEmail,
	finishAccountErasure,
	requeueAccountErasure
} from '$lib/server/privacy';

async function removeQuietly(userId: string, imageUrl: string | null) {
	try {
		await deleteOwnedAvatar(userId, imageUrl);
		return true;
	} catch (err) {
		console.warn('[account] avatar delete failed:', JSON.stringify(serializeError(err)));
		return false;
	}
}

export const load: PageServerLoad = async ({ locals }) => {
	const user = requireAuthenticatedUser(locals);
	return getAccountDashboard(user.id);
};

export const actions: Actions = {
	updateProfile: async ({ locals, request }) => {
		if (!locals.user) return fail(401, { profileError: 'Not signed in' });
		const userId = locals.user.id;

		const formData = await request.formData();
		const name = String(formData.get('name') ?? '').trim();
		const avatar = formData.get('avatar');
		const removeAvatar = formData.get('removeAvatar') === 'on';

		if (name.length === 0) {
			return fail(400, { profileError: 'Display name is required' });
		}
		if (name.length > 120) {
			return fail(400, { profileError: 'Display name is too long' });
		}

		const updates: { name: string; image?: string | null } = { name };
		let uploaded: string | null = null;

		if (removeAvatar) {
			updates.image = null;
		} else if (avatar instanceof File && avatar.size > 0) {
			try {
				uploaded = await uploadAvatar(avatar, userId);
				updates.image = uploaded;
			} catch (err) {
				const message = err instanceof Error ? err.message : 'Upload failed';
				return fail(400, { profileError: message });
			}
		}

		// Lock the row: an account erased meanwhile is not written to, and its new photo goes.
		let saved: { oldImage: string | null } | { erasure: string | null };
		try {
			saved = await db.transaction(async (tx) => {
				const [current] = await tx
					.select({ image: userTable.image, email: userTable.email })
					.from(userTable)
					.where(eq(userTable.id, userId))
					.for('update');
				if (!current || current.email === buildDeletedEmail(userId)) {
					// Erased while this photo uploaded: queue the erasure again in this transaction,
					// before trying to remove the photo, so it is never reported complete with it left.
					return { erasure: uploaded ? await requeueAccountErasure(userId, tx) : null };
				}
				await tx.update(userTable).set(updates).where(eq(userTable.id, userId));
				return { oldImage: current.image };
			});
		} catch (err) {
			console.warn('[account] profile save failed:', JSON.stringify(serializeError(err)));
			await removeQuietly(userId, uploaded);
			return fail(503, { profileError: 'Your profile could not be saved. Try again.' });
		}
		if ('erasure' in saved) {
			// Photo gone: finish the requeued erasure now. Otherwise it waits for the retry queue.
			if ((await removeQuietly(userId, uploaded)) && saved.erasure) {
				await finishAccountErasure(saved.erasure).catch((err) =>
					console.warn('[account] erasure finish failed:', JSON.stringify(serializeError(err)))
				);
			}
			return fail(410, { profileError: 'This account has been deleted.' });
		}

		// The old photo goes only once nothing links to it; a leftover is removed at erasure.
		if (updates.image !== undefined && saved.oldImage !== updates.image) {
			await removeQuietly(userId, saved.oldImage);
		}

		return { profileSuccess: 'Profile updated' };
	}
};
