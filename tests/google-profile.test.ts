import { describe, expect, it, vi } from 'vitest';
import { backfillGoogleProfile, updateEmptyProfileFields } from '../src/lib/server/google-profile';

const headers = new Headers();

describe('backfillGoogleProfile', () => {
	it('fills only the missing Google profile fields', async () => {
		const updateUserProfile = vi.fn(async () => {});

		const result = await backfillGoogleProfile('user-1', headers, {
			findLinkedGoogleAccount: async () => ({ id: 'account-row-1' }),
			getUserProfile: async () => ({ name: 'Existing Name', image: null }),
			getGoogleAccountInfo: async () => ({
				user: {
					name: 'Google Name',
					image: 'https://example.com/google-avatar.png'
				}
			}),
			updateUserProfile
		});

		expect(result).toEqual({ linked: true, updated: true });
		expect(updateUserProfile).toHaveBeenCalledWith('user-1', {
			image: 'https://example.com/google-avatar.png'
		});
	});

	it('does not overwrite an existing local profile', async () => {
		const updateUserProfile = vi.fn(async () => {});

		const result = await backfillGoogleProfile('user-1', headers, {
			findLinkedGoogleAccount: async () => ({ id: 'account-row-1' }),
			getUserProfile: async () => ({
				name: 'Local Name',
				image: 'https://example.com/local-avatar.png'
			}),
			getGoogleAccountInfo: async () => ({
				user: {
					name: 'Google Name',
					image: 'https://example.com/google-avatar.png'
				}
			}),
			updateUserProfile
		});

		expect(result).toEqual({ linked: true, updated: false });
		expect(updateUserProfile).not.toHaveBeenCalled();
	});

	it('skips backfill when no Google account is linked', async () => {
		const updateUserProfile = vi.fn(async () => {});

		const result = await backfillGoogleProfile('user-1', headers, {
			findLinkedGoogleAccount: async () => null,
			getUserProfile: async () => ({ name: '', image: null }),
			getGoogleAccountInfo: async () => ({
				user: {
					name: 'Google Name',
					image: 'https://example.com/google-avatar.png'
				}
			}),
			updateUserProfile
		});

		expect(result).toEqual({ linked: false, updated: false });
		expect(updateUserProfile).not.toHaveBeenCalled();
	});
});

describe('backfillGoogleProfile account lookup', () => {
	it('passes the local account row id to accountInfo', async () => {
		const getGoogleAccountInfo = vi.fn(async () => ({ user: { name: 'Google Name' } }));

		await backfillGoogleProfile('user-1', headers, {
			findLinkedGoogleAccount: async () => ({ id: 'account-row-1' }),
			getUserProfile: async () => ({ name: 'Local Name', image: null }),
			getGoogleAccountInfo,
			updateUserProfile: async () => {}
		});

		expect(getGoogleAccountInfo).toHaveBeenCalledWith('account-row-1', headers);
	});
});

describe('updateEmptyProfileFields', () => {
	const runIfDb = it.runIf(Boolean(process.env.DATABASE_URL));

	runIfDb('fills empty fields of a live account and never writes to an erased one', async () => {
		const { db } = await import('$lib/server/db');
		const { user } = await import('$lib/server/db/schema');
		const { buildDeletedEmail } = await import('$lib/server/privacy');
		const { eq } = await import('drizzle-orm');
		const live = crypto.randomUUID();
		const erased = crypto.randomUUID();
		await db.insert(user).values([
			{ id: live, name: '', email: live + '@example.test', image: null },
			{ id: erased, name: '', email: buildDeletedEmail(erased), image: null }
		]);
		const row = async (id: string) => (await db.select().from(user).where(eq(user.id, id)))[0];
		const google = { name: 'Google Name', image: 'https://example.com/google-avatar.png' };
		try {
			await expect(updateEmptyProfileFields(live, google)).resolves.toBe(true);
			expect(await row(live)).toMatchObject(google);
			// A second sign-in does not overwrite what is now set.
			await expect(updateEmptyProfileFields(live, { name: 'Other' })).resolves.toBe(false);

			await expect(updateEmptyProfileFields(erased, google)).resolves.toBe(false);
			expect(await row(erased)).toMatchObject({ name: '', image: null });
		} finally {
			await db.delete(user).where(eq(user.id, live));
			await db.delete(user).where(eq(user.id, erased));
		}
	});
});
