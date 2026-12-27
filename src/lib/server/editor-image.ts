import { nullableString, validateHttpUrl } from './admin-content';
import { uploadImage } from './upload';

/** A picture is a web address, or one of the site's own files such as "/red-pages-logos/shop.jpg". */
export function validateCoverPicture(
	issues: string[],
	formData: FormData,
	field = 'imageUrl'
): void {
	const url = nullableString(formData, field);
	if (url && /^\/[^/\\\s]/.test(url)) return;
	validateHttpUrl(
		issues,
		url,
		`Check the ${field === 'logoUrl' ? 'logo' : 'picture'} link. It should start with https://`
	);
}

/**
 * Store a picture chosen in a listing editor and put its address in `imageUrl` (or `logoUrl`),
 * so the rest of the save reads one field. Returns what went wrong, if anything.
 */
export async function storeCoverPicture(
	formData: FormData,
	scope: Parameters<typeof uploadImage>[1],
	field: 'imageUrl' | 'logoUrl' = 'imageUrl'
): Promise<string | undefined> {
	const image = formData.get(field === 'logoUrl' ? 'logo' : 'image');
	if (!(image instanceof File) || image.size === 0) return;
	try {
		formData.set(field, await uploadImage(image, scope));
	} catch (error) {
		return error instanceof Error ? error.message : 'The picture could not be saved.';
	}
}
