/**
 * Reusable file upload: validate type/size, store under object storage, return a direct public asset URL.
 */
import { randomUUID } from 'crypto';
import { putUploadObject } from '$lib/server/object-storage';

export const MAX_IMAGE_SIZE = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const EXT_MAP: Record<string, string> = {
	'image/jpeg': 'jpg',
	'image/png': 'png',
	'image/webp': 'webp'
};

function matchesImageType(bytes: Uint8Array, type: string): boolean {
	const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
	switch (type) {
		case 'image/jpeg':
			return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
		case 'image/png':
			return bytes[0] === 0x89 && ascii(1, 8) === 'PNG\r\n\x1a\n';
		case 'image/webp':
			return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
		default:
			return false;
	}
}

export type UploadScope =
	| 'events'
	| 'organizations'
	| 'venues'
	| 'brand'
	| 'funding'
	| 'red-pages'
	| 'jobs'
	| 'toolbox'
	| 'avatars';

/**
 * Upload an image file to object storage. Returns the direct public asset URL.
 * Validates type and size; throws if invalid. `namePrefix` starts the file name (avatars use it
 * to mark the owner).
 */
export async function uploadImage(
	file: File,
	scope: UploadScope,
	namePrefix = ''
): Promise<string> {
	if (file.size === 0) throw new Error('File is empty');
	if (file.size > MAX_IMAGE_SIZE) throw new Error('Image must be 5 MB or smaller');
	if (!ALLOWED_IMAGE_TYPES.includes(file.type)) throw new Error('Image must be JPG, PNG, or WebP');

	const ext = EXT_MAP[file.type] ?? 'jpg';
	const baseName = `${namePrefix}${randomUUID().slice(0, 8)}-${Date.now()}`;
	const fileName = `${baseName}.${ext}`;
	const buf = Buffer.from(await file.arrayBuffer());
	// The declared type comes from the browser; the bytes are what gets served.
	if (!matchesImageType(buf, file.type))
		throw new Error('This file does not open as a picture. Choose another.');
	return await putUploadObject(`${scope}/${fileName}`, buf, file.type);
}
