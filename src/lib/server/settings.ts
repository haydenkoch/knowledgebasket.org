/**
 * Site settings (branding, etc.) key-value store.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { db, type DbExecutor } from '$lib/server/db';
import { siteSettings } from '$lib/server/db/schema';

export async function getSetting(key: string, database: DbExecutor = db): Promise<string | null> {
	const rows = await database.select().from(siteSettings).where(eq(siteSettings.key, key)).limit(1);
	return rows[0]?.value ?? null;
}

/** The uploaded logo and favicon, or null where the built-in one is used. */
export async function getBrandImages() {
	const rows = await db
		.select({ key: siteSettings.key, value: siteSettings.value })
		.from(siteSettings)
		.where(inArray(siteSettings.key, [BRAND_LOGO_KEY, BRAND_FAVICON_KEY]));
	const valueOf = (key: string) => rows.find((row) => row.key === key)?.value ?? null;
	return { logoUrl: valueOf(BRAND_LOGO_KEY), faviconUrl: valueOf(BRAND_FAVICON_KEY) };
}

export async function setSetting(
	key: string,
	value: string,
	database: DbExecutor = db
): Promise<void> {
	await database.insert(siteSettings).values({ key, value }).onConflictDoUpdate({
		target: siteSettings.key,
		set: { value }
	});
}

/** Saves only while the setting is still `previous` (null: not set yet). False when it is not. */
export async function replaceSetting(
	key: string,
	previous: string | null,
	value: string,
	database: DbExecutor = db
): Promise<boolean> {
	const saved =
		previous === null
			? await database
					.insert(siteSettings)
					.values({ key, value })
					.onConflictDoNothing()
					.returning({ key: siteSettings.key })
			: await database
					.update(siteSettings)
					.set({ value })
					.where(and(eq(siteSettings.key, key), eq(siteSettings.value, previous)))
					.returning({ key: siteSettings.key });
	return saved.length > 0;
}

export const BRAND_LOGO_KEY = 'brand_logo_url';
export const BRAND_FAVICON_KEY = 'brand_favicon_url';
