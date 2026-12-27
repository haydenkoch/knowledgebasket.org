import { and, eq, ne } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { user } from '$lib/server/db/auth.schema';
import { deleteUploadObject, listUploadKeys } from '$lib/server/object-storage';
import { uploadImage } from '$lib/server/upload';
import { getPublicAssetBaseUrl } from '$lib/config/public-assets';
import { avatarOwnerPrefix } from '../../../scripts/lib/media-policy.mjs';

// The owner tag is part of the shared media policy, which checks it before serving an avatar.
export { avatarOwnerPrefix };

export function uploadAvatar(file: File, userId: string) {
	return uploadImage(file, 'avatars', avatarOwnerPrefix(userId).slice('avatars/'.length));
}

/**
 * Deletes the avatar at `imageUrl` if this account owns it: a tagged upload of this account, or
 * an untagged upload from before tagging that no other account shows (Better Auth lets a user
 * point image at any URL). Throws when storage fails, so the caller can keep it on record.
 */
export async function deleteOwnedAvatar(userId: string, imageUrl: string | null) {
	const prefix = `${getPublicAssetBaseUrl()}/avatars/`;
	const name = imageUrl?.startsWith(prefix) ? imageUrl.slice(prefix.length) : '';
	if (!/^[\w.-]+$/.test(name)) return;
	const key = `avatars/${name}`;
	if (/^o[0-9a-f]{20}-/.test(name)) {
		if (key.startsWith(avatarOwnerPrefix(userId))) await deleteUploadObject(key);
		return;
	}
	const [sharedWith] = await db
		.select({ id: user.id })
		.from(user)
		.where(and(eq(user.image, imageUrl!), ne(user.id, userId)))
		.limit(1);
	if (!sharedWith) await deleteUploadObject(key);
}

/** Deletes every tagged avatar this account uploaded. Throws when storage fails. */
export async function deleteAllOwnedAvatars(userId: string) {
	const keys = await listUploadKeys(avatarOwnerPrefix(userId));
	// R2 deletes at most 1,000 keys a call.
	for (let start = 0; start < keys.length; start += 1000) {
		await deleteUploadObject(keys.slice(start, start + 1000));
	}
	return keys.length;
}
