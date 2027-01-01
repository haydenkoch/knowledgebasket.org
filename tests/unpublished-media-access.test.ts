import { inArray } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const getSession = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/auth', () => ({ auth: { api: { getSession } } }));

// Review 2, P2-3: the public file route served any stored key, so a pending submission's image
// or a taken-down listing's files stayed readable by anyone with the link.
describe.runIf(Boolean(process.env.DATABASE_URL))('unpublished media', () => {
	const marker = crypto.randomUUID();
	const publishedKey = `events/pub-${marker}.png`;
	const pendingKey = `events/pending-${marker}.png`;
	const embeddedKey = `events/inline-${marker}.png`;
	const ids: string[] = [];
	const userIds: string[] = [];
	const get = vi.fn(async () => ({
		body: new Response('png').body,
		size: 3,
		uploaded: new Date(),
		httpEtag: '"png"',
		httpMetadata: { contentType: 'image/png', cacheControl: 'public, max-age=31536000, immutable' }
	}));

	const edge = { match: vi.fn(), put: vi.fn() };
	const waitUntil = vi.fn();

	async function read(key: string, withEdge = false) {
		const { GET } = await import('../src/routes/uploads/[...path]/+server');
		const url = new URL(`https://kb.example.com/uploads/${key}`);
		return GET({
			params: { path: key },
			url,
			request: new Request(url),
			platform: {
				env: { UPLOADS: { get } },
				...(withEdge ? { caches: { default: edge }, context: { waitUntil } } : {})
			}
		} as never);
	}

	beforeEach(async () => {
		getSession.mockReset();
		edge.match.mockReset();
		edge.put.mockReset();
		waitUntil.mockReset();
		if (ids.length) return;
		const { createEvent } = await import('$lib/server/events');
		const published = await createEvent({
			title: 'Published ' + marker,
			startDate: '2099-06-10T18:00:00.000Z',
			imageUrl: `https://kb.example.com/uploads/${publishedKey}`,
			status: 'published'
		});
		const pending = await createEvent({
			title: 'Pending ' + marker,
			startDate: '2099-06-10T18:00:00.000Z',
			imageUrl: `https://kb.example.com/uploads/${pendingKey}`,
			status: 'pending'
		});
		const withInlineImage = await createEvent({
			title: 'Inline ' + marker,
			startDate: '2099-06-10T18:00:00.000Z',
			description: `<p>Map: <img src="/uploads/${embeddedKey}"></p>`,
			status: 'published'
		});
		ids.push(published.id, pending.id, withInlineImage.id);
	});

	afterAll(async () => {
		const { db } = await import('$lib/server/db');
		const { events, user } = await import('$lib/server/db/schema');
		if (ids.length) await db.delete(events).where(inArray(events.id, ids));
		await db.delete(user).where(inArray(user.id, userIds));
	});

	it('serves a published record’s file to anyone, briefly cached', async () => {
		const response = await read(publishedKey);
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300');
		expect(getSession).not.toHaveBeenCalled();
	});

	it('hides a pending record’s file and unknown keys from visitors', async () => {
		getSession.mockResolvedValue(null);
		await expect(read(pendingKey)).rejects.toMatchObject({ status: 404 });
		await expect(read(`events/orphan-${marker}.png`)).rejects.toMatchObject({ status: 404 });
		getSession.mockResolvedValue({ user: { id: 'u', role: 'user' }, session: {} });
		await expect(read(pendingKey)).rejects.toMatchObject({ status: 404 });
	});

	it('shows a pending record’s file to moderators without caching it', async () => {
		getSession.mockResolvedValue({ user: { id: 'm', role: 'moderator' }, session: {} });
		const response = await read(pendingKey);
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('private, no-store');
	});

	it('finds a file linked only inside a visible description', async () => {
		expect((await read(embeddedKey)).status).toBe(200);
	});

	it('keeps files anyone may read in the edge cache, and nothing else', async () => {
		edge.match.mockResolvedValue(undefined);
		const response = await read(publishedKey, true);
		expect(response.status).toBe(200);
		expect(edge.put).toHaveBeenCalledWith(
			`https://kb.example.com/uploads/${publishedKey}`,
			expect.any(Response)
		);
		expect(waitUntil).toHaveBeenCalledTimes(1);

		edge.put.mockReset();
		getSession.mockResolvedValue({ user: { id: 'm', role: 'admin' }, session: {} });
		expect((await read(pendingKey, true)).status).toBe(200);
		getSession.mockResolvedValue(null);
		await expect(read(pendingKey, true)).rejects.toMatchObject({ status: 404 });
		expect(edge.put).not.toHaveBeenCalled();

		const cached = new Response('cached');
		edge.match.mockResolvedValue(cached);
		get.mockClear();
		expect(await read(pendingKey, true)).toBe(cached);
		expect(get).not.toHaveBeenCalled();
	});

	// Review 3, P1-1: a substring anywhere in a visible record, or any profile photo, made the
	// exact private object public and put it in the shared cache.
	it('needs the exact key from a field that may publish it', async () => {
		const { createEvent } = await import('$lib/server/events');
		const { db } = await import('$lib/server/db');
		const { user } = await import('$lib/server/db/schema');
		const { avatarOwnerPrefix } = await import('$lib/server/avatar-storage');
		const longer = await createEvent({
			title: 'Near miss ' + marker,
			startDate: '2099-06-10T18:00:00.000Z',
			description: `<p>See https://other.example.org/uploads/${pendingKey} and <img src="/uploads/${pendingKey}.bak"></p>`,
			status: 'published'
		});
		ids.push(longer.id);
		const [owner, other] = [crypto.randomUUID(), crypto.randomUUID()];
		userIds.push(owner, other);
		const ownAvatar = `${avatarOwnerPrefix(owner)}${marker}.png`;
		const hiddenAvatar = `${avatarOwnerPrefix(crypto.randomUUID())}${marker}.png`;
		await db.insert(user).values([
			{ id: owner, name: 'Owner', email: owner + '@example.test', image: `/uploads/${ownAvatar}` },
			// Better Auth lets a user point image at any URL, here another account's photo.
			{
				id: other,
				name: 'Other',
				email: other + '@example.test',
				image: `/uploads/${hiddenAvatar}`
			}
		]);

		getSession.mockResolvedValue(null);
		edge.match.mockResolvedValue(undefined);
		await expect(read(pendingKey, true)).rejects.toMatchObject({ status: 404 });
		await expect(read(hiddenAvatar, true)).rejects.toMatchObject({ status: 404 });
		expect(edge.put).not.toHaveBeenCalled();
		expect((await read(ownAvatar)).status).toBe(200);
	});

	// Review 4, P1-A: an organization's About is plain text, yet a link typed there published the
	// file and put it in the shared cache.
	it('keeps a file named only in plain text private and out of the cache', async () => {
		const { db } = await import('$lib/server/db');
		const { organizations } = await import('$lib/server/db/schema');
		const [org] = await db
			.insert(organizations)
			.values({
				slug: 'about-' + marker,
				name: 'About ' + marker,
				description: `Our flyer: <img src="/uploads/${pendingKey}"> https://kb.example.com/uploads/${pendingKey}`
			})
			.returning({ id: organizations.id });
		try {
			getSession.mockResolvedValue(null);
			edge.match.mockResolvedValue(undefined);
			await expect(read(pendingKey, true)).rejects.toMatchObject({ status: 404 });
			expect(edge.put).not.toHaveBeenCalled();
		} finally {
			const { eq } = await import('drizzle-orm');
			await db.delete(organizations).where(eq(organizations.id, org.id));
		}
	});

	it('does not let a profile photo publish another folder', async () => {
		const { db } = await import('$lib/server/db');
		const { user } = await import('$lib/server/db/schema');
		const id = crypto.randomUUID();
		userIds.push(id);
		await db.insert(user).values({
			id,
			name: 'Pointer',
			email: id + '@example.test',
			image: `/uploads/${pendingKey}`
		});
		getSession.mockResolvedValue(null);
		await expect(read(pendingKey)).rejects.toMatchObject({ status: 404 });
	});

	it('needs no lookup for site files and placeholders', async () => {
		const response = await read('placeholders/landscapes/960/a.webp');
		expect(response.status).toBe(200);
		expect(getSession).not.toHaveBeenCalled();
	});
});
