import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import {
	getBrandImages,
	setSetting,
	BRAND_LOGO_KEY,
	BRAND_FAVICON_KEY
} from '$lib/server/settings';
import { uploadImage } from '$lib/server/upload';
import { siteAdminActions, siteAdminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = siteAdminLoad(() => getBrandImages());

export const actions: Actions = siteAdminActions({
	uploadLogo: async ({ request }) => {
		const fd = await request.formData();
		const file = fd.get('logo') as File | null;
		if (!file || file.size === 0) return fail(400, { success: false, error: 'Choose a file' });
		try {
			const url = await uploadImage(file, 'brand');
			await setSetting(BRAND_LOGO_KEY, url);
			return { success: true };
		} catch (e) {
			return fail(400, { success: false, error: e instanceof Error ? e.message : 'Upload failed' });
		}
	},
	uploadFavicon: async ({ request }) => {
		const fd = await request.formData();
		const file = fd.get('favicon') as File | null;
		if (!file || file.size === 0) return fail(400, { success: false, error: 'Choose a file' });
		try {
			const url = await uploadImage(file, 'brand');
			await setSetting(BRAND_FAVICON_KEY, url);
			return { success: true };
		} catch (e) {
			return fail(400, { success: false, error: e instanceof Error ? e.message : 'Upload failed' });
		}
	}
});
