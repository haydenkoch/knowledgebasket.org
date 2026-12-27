import type { LayoutServerLoad } from './$types';
import { getBrandImages } from '$lib/server/settings';
import { resolveSeoOrigin } from '$lib/server/seo';

export const load: LayoutServerLoad = async ({ locals, url }) => {
	let brandLogoUrl: string | null = null;
	let brandFaviconUrl: string | null = null;
	try {
		({ logoUrl: brandLogoUrl, faviconUrl: brandFaviconUrl } = await getBrandImages());
	} catch {
		// site_settings table may not exist yet (run pnpm db:push); use defaults
	}
	return {
		brandLogoUrl,
		brandFaviconUrl,
		seoOrigin: resolveSeoOrigin(url),
		user: locals.user ?? null
	};
};
