import { afterEach, expect, it, vi } from 'vitest';

const bucket = vi.hoisted(() => ({
	put: vi.fn(async () => undefined as unknown),
	delete: vi.fn(async () => undefined),
	list: vi.fn(async () => ({ objects: [] as { key: string }[], truncated: false }))
}));
vi.mock('$app/server', () => ({
	getRequestEvent: () => ({ platform: { env: { UPLOADS: bucket } } })
}));
// Lets a test make every profile write fail, as a database outage would.
const writes = vi.hoisted(() => ({ fail: false, failUpdates: false }));
vi.mock('$lib/server/db', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/server/db')>();
	const down = () => {
		throw new Error('database unavailable');
	};
	const db = new Proxy(real.db, {
		get: (target, property) =>
			(writes.fail && (property === 'transaction' || property === 'update')) ||
			(writes.failUpdates && property === 'update')
				? down
				: Reflect.get(target, property)
	});
	return { ...real, db };
});
vi.mock('$env/dynamic/public', () => ({
	env: { PUBLIC_ASSET_BASE_URL: 'https://kb.example.com/uploads' }
}));

const runIfDb = it.runIf(Boolean(process.env.DATABASE_URL));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const BASE = 'https://kb.example.com/uploads/';

async function setUp() {
	const { db } = await import('$lib/server/db');
	const { user } = await import('$lib/server/db/schema');
	const { avatarOwnerPrefix } = await import('$lib/server/avatar-storage');
	const { actions } = await import('../src/routes/account/+page.server');
	const { eq } = await import('drizzle-orm');
	const id = crypto.randomUUID();
	const oldKey = `${avatarOwnerPrefix(id)}old.png`;
	await db
		.insert(user)
		.values({ id, name: 'Uploader', email: id + '@example.test', image: BASE + oldKey });
	const save = () => {
		const form = new FormData();
		form.set('name', 'Uploader');
		form.set('avatar', new File([PNG], 'me.png', { type: 'image/png' }));
		const request = new Request('http://localhost/account?/updateProfile', {
			method: 'POST',
			body: form
		});
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		return (actions.updateProfile as any)({ locals: { user: { id } }, request });
	};
	const row = async () => (await db.select().from(user).where(eq(user.id, id)))[0];
	const deletedKeys = () => bucket.delete.mock.calls.flat();
	const putKey = () => (bucket.put.mock.calls[0] as unknown[] | undefined)?.[0] as string;
	return { db, id, oldKey, save, row, deletedKeys, putKey };
}

afterEach(async () => {
	writes.fail = false;
	writes.failUpdates = false;
	bucket.list.mockReset().mockResolvedValue({ objects: [], truncated: false });
	bucket.put.mockReset().mockResolvedValue(undefined);
	bucket.delete.mockReset().mockResolvedValue(undefined);
});

runIfDb('replaces the photo, then removes the old one', async () => {
	const { db, id, oldKey, save, row, deletedKeys, putKey } = await setUp();
	const { user } = await import('$lib/server/db/schema');
	const { eq } = await import('drizzle-orm');
	try {
		await expect(save()).resolves.toEqual({ profileSuccess: 'Profile updated' });
		expect((await row()).image).toBe(BASE + putKey());
		expect(deletedKeys()).toEqual([oldKey]);
	} finally {
		await db.delete(user).where(eq(user.id, id));
	}
});

runIfDb('keeps the old photo when the profile cannot be saved', async () => {
	const { db, id, oldKey, save, row, deletedKeys, putKey } = await setUp();
	const { user } = await import('$lib/server/db/schema');
	const { eq } = await import('drizzle-orm');
	try {
		writes.fail = true;
		await save().catch(() => undefined);
		writes.fail = false;
		expect((await row()).image).toBe(BASE + oldKey);
		expect(deletedKeys()).not.toContain(oldKey);
		// The photo uploaded for the failed save is not left behind.
		expect(deletedKeys()).toEqual([putKey()]);
	} finally {
		writes.fail = false;
		await db.delete(user).where(eq(user.id, id));
	}
});

runIfDb('does not give an account erased during the upload its new photo', async () => {
	const { db, id, save, row, deletedKeys, putKey } = await setUp();
	const { privacyRequests, user } = await import('$lib/server/db/schema');
	const { deleteUserAccount } = await import('$lib/server/privacy');
	const { eq } = await import('drizzle-orm');
	try {
		// Erasure finishes, its storage scan included, while the new photo is still uploading.
		bucket.put.mockImplementationOnce(async () => {
			await deleteUserAccount(id);
			return undefined;
		});
		const result = await save();
		expect(result).toMatchObject({ status: 410 });
		const erased = await row();
		expect(erased.image).toBeNull();
		expect(erased.name).toBe('Deleted User');
		expect(deletedKeys()).toContain(putKey());
	} finally {
		await db.delete(privacyRequests).where(eq(privacyRequests.userId, id));
		await db.delete(user).where(eq(user.id, id));
	}
});

runIfDb('retries the erasure when a photo uploaded during it cannot be removed', async () => {
	const { db, id, save, putKey } = await setUp();
	const { privacyRequests, user } = await import('$lib/server/db/schema');
	const { deleteUserAccount, finishAccountErasure } = await import('$lib/server/privacy');
	const { eq } = await import('drizzle-orm');
	const request = async () =>
		(await db.select().from(privacyRequests).where(eq(privacyRequests.userId, id)))[0];
	try {
		bucket.put.mockImplementationOnce(async () => {
			await deleteUserAccount(id);
			return undefined;
		});
		// The erasure itself finishes; only removing the late upload fails.
		bucket.delete.mockImplementation(async (...args: unknown[]) => {
			if ([args[0]].flat().includes(putKey())) throw new Error('storage unavailable');
			return undefined;
		});
		expect(await save()).toMatchObject({ status: 410 });
		const queued = await request();
		expect(queued.status).toBe('in_review');
		expect(queued.fulfilledAt).toBeNull();
		expect(queued.details).toHaveProperty('pendingStorage');

		// Storage is back: the retry (as the admin queue runs it) finds the account's tagged file and finishes the erasure.
		bucket.delete.mockReset().mockResolvedValue(undefined);
		bucket.list.mockResolvedValueOnce({ objects: [{ key: putKey() }], truncated: false });
		await expect(finishAccountErasure(queued.id)).resolves.toBe(true);
		expect(bucket.delete.mock.calls.flat(2)).toContain(putKey());
		expect((await request()).status).toBe('fulfilled');
	} finally {
		bucket.list.mockReset().mockResolvedValue({ objects: [], truncated: false });
		await db.delete(privacyRequests).where(eq(privacyRequests.userId, id));
		await db.delete(user).where(eq(user.id, id));
	}
});

// Review 5, P2 (reconciliation item 14): the requeue above could be undone by the erasure it raced.
runIfDb(
	'keeps the erasure queued when a photo it could not remove lands while it finishes',
	async () => {
		const { db, id, save, putKey } = await setUp();
		const { privacyRequests, user } = await import('$lib/server/db/schema');
		const { deleteUserAccount, finishAccountErasure } = await import('$lib/server/privacy');
		const { eq } = await import('drizzle-orm');
		const request = async () =>
			(await db.select().from(privacyRequests).where(eq(privacyRequests.userId, id)))[0];
		try {
			bucket.delete.mockImplementation(async (...args: unknown[]) => {
				if (putKey() && [args[0]].flat().includes(putKey())) throw new Error('storage unavailable');
				return undefined;
			});
			// The erasure has scanned storage when the upload lands, fails to go, and is requeued.
			let saved: unknown;
			bucket.list.mockImplementationOnce(async () => {
				saved = await save();
				return { objects: [], truncated: false };
			});
			await deleteUserAccount(id);
			expect(saved).toMatchObject({ status: 410 });
			const queued = await request();
			expect(queued.status).toBe('in_review');
			expect(queued.fulfilledAt).toBeNull();
			expect(queued.details).toHaveProperty('pendingStorage');

			// The retry still finds and removes it.
			bucket.delete.mockReset().mockResolvedValue(undefined);
			bucket.list.mockResolvedValueOnce({ objects: [{ key: putKey() }], truncated: false });
			await expect(finishAccountErasure(queued.id)).resolves.toBe(true);
			expect(bucket.delete.mock.calls.flat(2)).toContain(putKey());
		} finally {
			await db.delete(privacyRequests).where(eq(privacyRequests.userId, id));
			await db.delete(user).where(eq(user.id, id));
		}
	}
);

runIfDb('records the requeue with the check that found the account erased', async () => {
	const { db, id, save, putKey } = await setUp();
	const { privacyRequests, user } = await import('$lib/server/db/schema');
	const { deleteUserAccount } = await import('$lib/server/privacy');
	const { eq } = await import('drizzle-orm');
	try {
		bucket.put.mockImplementationOnce(async () => {
			await deleteUserAccount(id);
			// Later writes outside a transaction fail, as a database blip would.
			writes.failUpdates = true;
			return undefined;
		});
		bucket.delete.mockImplementation(async (...args: unknown[]) => {
			if ([args[0]].flat().includes(putKey())) throw new Error('storage unavailable');
			return undefined;
		});
		expect(await save()).toMatchObject({ status: 410 });
		writes.failUpdates = false;
		const [queued] = await db.select().from(privacyRequests).where(eq(privacyRequests.userId, id));
		expect(queued.status).toBe('in_review');
		expect(queued.details).toHaveProperty('pendingStorage');
	} finally {
		writes.failUpdates = false;
		await db.delete(privacyRequests).where(eq(privacyRequests.userId, id));
		await db.delete(user).where(eq(user.id, id));
	}
});
