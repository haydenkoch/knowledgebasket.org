import { expect, it, vi } from 'vitest';

const bucket = vi.hoisted(() => ({
	delete: vi.fn(),
	list: vi.fn(async () => ({ objects: [] as { key: string }[], truncated: false }))
}));
vi.mock('$app/server', () => ({
	getRequestEvent: () => ({ platform: { env: { UPLOADS: bucket } } })
}));
vi.mock('$env/dynamic/public', () => ({
	env: { PUBLIC_ASSET_BASE_URL: 'https://kb.example.com/uploads' }
}));

it.runIf(Boolean(process.env.DATABASE_URL))(
	'leaves the account untouched when deletion fails partway',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, privacyRequests, session, user } = await import('$lib/server/db/schema');
		const { deleteUserAccount } = await import('$lib/server/privacy');
		const { eq, sql } = await import('drizzle-orm');
		const id = crypto.randomUUID();
		await db.insert(user).values({ id, name: 'Contributor', email: id + '@example.test' });
		// Make the final anonymizing update fail after the earlier steps have run.
		await db.execute(
			sql.raw(`
				create or replace function fail_account_delete_test() returns trigger as $$
				begin raise exception 'simulated failure'; end $$ language plpgsql;
				create trigger fail_account_delete_test before update on "user"
				for each row when (old.id = '${id}') execute function fail_account_delete_test();
			`)
		);
		try {
			await db.insert(session).values({
				id,
				userId: id,
				token: id,
				expiresAt: new Date(Date.now() + 86_400_000),
				updatedAt: new Date()
			});
			await db.insert(events).values({
				title: 'Submission',
				slug: id,
				submittedById: id,
				contactEmail: 'contact@example.test'
			});

			await expect(deleteUserAccount(id)).rejects.toThrow();

			expect(await db.select().from(session).where(eq(session.userId, id))).toHaveLength(1);
			expect(
				await db.select().from(privacyRequests).where(eq(privacyRequests.userId, id))
			).toHaveLength(0);
			const [submission] = await db
				.select({ contactEmail: events.contactEmail })
				.from(events)
				.where(eq(events.slug, id));
			expect(submission?.contactEmail).toBe('contact@example.test');
		} finally {
			await db.execute(
				sql.raw(`
					drop trigger if exists fail_account_delete_test on "user";
					drop function if exists fail_account_delete_test();
				`)
			);
			await db.delete(privacyRequests).where(eq(privacyRequests.userId, id));
			await db.delete(events).where(eq(events.slug, id));
			await db.delete(user).where(eq(user.id, id));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'removes reset links and the uploaded avatar, and stays open until storage works',
	async () => {
		const { db } = await import('$lib/server/db');
		const { privacyRequests, user, verification } = await import('$lib/server/db/schema');
		const { deleteUserAccount, retryPendingAccountErasures } = await import('$lib/server/privacy');
		const { eq, inArray } = await import('drizzle-orm');
		const ids = [
			crypto.randomUUID(),
			crypto.randomUUID(),
			crypto.randomUUID(),
			crypto.randomUUID()
		];
		const [deleted, failing, copier, owner] = ids;
		const avatar = (name: string) => `https://kb.example.com/uploads/avatars/${name}.png`;
		await db.insert(user).values([
			{ id: deleted, name: 'Deleted', email: deleted + '@example.test', image: avatar('own') },
			{ id: failing, name: 'Failing', email: failing + '@example.test', image: avatar('fail') },
			// Better Auth lets a user point image at any URL, including someone else's avatar.
			{ id: copier, name: 'Copier', email: copier + '@example.test', image: avatar('theirs') },
			{ id: owner, name: 'Owner', email: owner + '@example.test', image: avatar('theirs') }
		]);
		// Better Auth stores a reset link as identifier `reset-password:<token>`, value = user ID.
		await db.insert(verification).values({
			id: crypto.randomUUID(),
			identifier: `reset-password:${deleted}`,
			value: deleted,
			expiresAt: new Date(Date.now() + 3_600_000)
		});
		const requestOf = async (id: string) =>
			(await db.select().from(privacyRequests).where(eq(privacyRequests.userId, id)))[0];
		try {
			bucket.delete.mockReset().mockResolvedValue(undefined);
			await expect(deleteUserAccount(deleted)).resolves.toMatchObject({ status: 'fulfilled' });
			expect(
				await db.select().from(verification).where(eq(verification.value, deleted))
			).toHaveLength(0);
			expect(bucket.delete).toHaveBeenCalledExactlyOnceWith('avatars/own.png');

			// The account is gone, but the request is not complete while the file remains.
			bucket.delete.mockReset().mockRejectedValue(new Error('R2 unavailable'));
			await expect(deleteUserAccount(failing)).resolves.toBeTruthy();
			expect(bucket.delete).toHaveBeenCalledExactlyOnceWith('avatars/fail.png');
			expect(await requestOf(failing)).toMatchObject({ status: 'in_review', fulfilledAt: null });
			expect((await requestOf(failing))?.details).toMatchObject({
				pendingStorage: { imageUrl: avatar('fail') }
			});
			await expect(retryPendingAccountErasures()).resolves.toBeGreaterThan(0);
			expect(await requestOf(failing)).toMatchObject({ status: 'in_review' });

			bucket.delete.mockReset().mockResolvedValue(undefined);
			await retryPendingAccountErasures();
			expect(bucket.delete).toHaveBeenCalledWith('avatars/fail.png');
			expect(await requestOf(failing)).toMatchObject({ status: 'fulfilled' });
			expect((await requestOf(failing))?.details).not.toHaveProperty('pendingStorage');

			bucket.delete.mockReset().mockResolvedValue(undefined);
			await deleteUserAccount(copier);
			expect(bucket.delete).not.toHaveBeenCalled();
		} finally {
			await db.delete(verification).where(inArray(verification.value, ids));
			await db.delete(privacyRequests).where(inArray(privacyRequests.userId, ids));
			await db.delete(user).where(inArray(user.id, ids));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'removes every avatar the account uploaded, not only the current one',
	async () => {
		const { db } = await import('$lib/server/db');
		const { privacyRequests, user } = await import('$lib/server/db/schema');
		const { deleteUserAccount } = await import('$lib/server/privacy');
		const { avatarOwnerPrefix } = await import('$lib/server/avatar-storage');
		const { eq } = await import('drizzle-orm');
		const id = crypto.randomUUID();
		const prefix = avatarOwnerPrefix(id);
		await db.insert(user).values({
			id,
			name: 'Uploader',
			email: id + '@example.test',
			image: `https://kb.example.com/uploads/${prefix}current.png`
		});
		try {
			bucket.delete.mockReset().mockResolvedValue(undefined);
			bucket.list
				.mockReset()
				.mockResolvedValueOnce({
					objects: [{ key: `${prefix}replaced.png` }],
					truncated: true,
					cursor: 'next'
				} as never)
				.mockResolvedValueOnce({
					objects: [{ key: `${prefix}current.png` }],
					truncated: false
				});
			await expect(deleteUserAccount(id)).resolves.toMatchObject({ status: 'fulfilled' });
			expect(bucket.list).toHaveBeenCalledWith({ prefix, cursor: undefined });
			expect(bucket.list).toHaveBeenCalledWith({ prefix, cursor: 'next' });
			expect(bucket.delete).toHaveBeenCalledWith([`${prefix}replaced.png`, `${prefix}current.png`]);
		} finally {
			bucket.list.mockReset().mockResolvedValue({ objects: [], truncated: false });
			await db.delete(privacyRequests).where(eq(privacyRequests.userId, id));
			await db.delete(user).where(eq(user.id, id));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'replacing or removing an avatar deletes only a photo the account owns',
	async () => {
		const { db } = await import('$lib/server/db');
		const { user } = await import('$lib/server/db/schema');
		const { avatarOwnerPrefix, deleteOwnedAvatar } = await import('$lib/server/avatar-storage');
		const { inArray } = await import('drizzle-orm');
		const [me, other] = [crypto.randomUUID(), crypto.randomUUID()];
		const url = (key: string) => `https://kb.example.com/uploads/${key}`;
		await db.insert(user).values([
			{ id: me, name: 'Me', email: me + '@example.test', image: url('avatars/shared.png') },
			{ id: other, name: 'Other', email: other + '@example.test', image: url('avatars/shared.png') }
		]);
		try {
			bucket.delete.mockReset().mockResolvedValue(undefined);
			await deleteOwnedAvatar(me, url(`${avatarOwnerPrefix(me)}a.png`));
			await deleteOwnedAvatar(me, url(`${avatarOwnerPrefix(other)}b.png`));
			await deleteOwnedAvatar(me, url('avatars/shared.png'));
			await deleteOwnedAvatar(me, url('avatars/mine-only.png'));
			expect(bucket.delete.mock.calls).toEqual([
				[`${avatarOwnerPrefix(me)}a.png`],
				['avatars/mine-only.png']
			]);
			bucket.delete.mockReset().mockRejectedValue(new Error('R2 unavailable'));
			await expect(deleteOwnedAvatar(me, url('avatars/mine-only.png'))).rejects.toThrow();
		} finally {
			await db.delete(user).where(inArray(user.id, [me, other]));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'removes the invites sent to the address, whatever its case',
	async () => {
		const { db } = await import('$lib/server/db');
		const { organizationInvites, organizations, privacyRequests, user } =
			await import('$lib/server/db/schema');
		const { deleteUserAccount } = await import('$lib/server/privacy');
		const { eq } = await import('drizzle-orm');
		const id = crypto.randomUUID();
		const email = id + '@example.test';
		await db.insert(user).values({ id, name: 'Invitee', email });
		const [organization] = await db
			.insert(organizations)
			.values({ slug: id, name: 'Invite org' })
			.returning();
		try {
			// The old site, which shares the database, stored invite addresses as typed.
			await db.insert(organizationInvites).values({
				organizationId: organization.id,
				email: email.toUpperCase(),
				role: 'editor',
				token: id,
				expiresAt: new Date(Date.now() + 86_400_000)
			});
			// One sent to an address the account held before, which still names the account.
			await db.insert(organizationInvites).values({
				organizationId: organization.id,
				email: 'earlier-' + email,
				role: 'editor',
				token: id + '-earlier',
				inviteeUserId: id,
				inviteeRecorded: true,
				revokedAt: new Date(),
				expiresAt: new Date(Date.now() + 86_400_000)
			});

			await deleteUserAccount(id);

			expect(
				await db
					.select()
					.from(organizationInvites)
					.where(eq(organizationInvites.organizationId, organization.id))
			).toHaveLength(0);
		} finally {
			await db.delete(organizations).where(eq(organizations.id, organization.id));
			await db.delete(privacyRequests).where(eq(privacyRequests.userId, id));
			await db.delete(user).where(eq(user.id, id));
		}
	}
);
