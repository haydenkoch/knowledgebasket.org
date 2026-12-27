import { getRequestEvent } from '$app/server';
import { buildPublicAssetUrl } from '$lib/config/public-assets';

export async function putUploadObject(
	objectKey: string,
	body: Uint8Array,
	contentType: string
): Promise<string> {
	const bucket = getRequestEvent().platform?.env.UPLOADS;
	if (!bucket) throw new Error('R2 uploads are not configured');
	const url = buildPublicAssetUrl(objectKey);
	await bucket.put(objectKey, body, {
		httpMetadata: { contentType, cacheControl: 'public, max-age=31536000, immutable' }
	});
	return url;
}

export async function deleteUploadObject(objectKey: string | string[]): Promise<void> {
	const bucket = getRequestEvent().platform?.env.UPLOADS;
	if (!bucket) throw new Error('R2 uploads are not configured');
	await bucket.delete(objectKey);
}

/** Every key under the prefix, following R2's pages. */
export async function listUploadKeys(prefix: string): Promise<string[]> {
	const bucket = getRequestEvent().platform?.env.UPLOADS;
	if (!bucket) throw new Error('R2 uploads are not configured');
	const keys: string[] = [];
	let cursor: string | undefined;
	do {
		const page = await bucket.list({ prefix, cursor });
		keys.push(...page.objects.map((object) => object.key));
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor);
	return keys;
}

export async function getObjectStorageHealth() {
	const bucket = getRequestEvent().platform?.env.UPLOADS;
	if (!bucket) return { configured: false, available: false };
	try {
		// A missing object is fine. A failed read means the binding is unavailable.
		await bucket.head('system/logo.png');
		return { configured: true, available: true };
	} catch {
		return { configured: true, available: false };
	}
}
