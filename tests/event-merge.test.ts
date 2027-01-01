import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'moves list items, saves, source records and the old address to the kept event',
	async () => {
		const { db } = await import('$lib/server/db');
		const {
			bookmarks,
			canonicalRecords,
			eventListItems,
			eventLists,
			events,
			eventSlugRedirects,
			recordLinks,
			user
		} = await import('$lib/server/db/schema');
		const { getRedirectToSlug, mergeEvents } = await import('$lib/server/events');
		const { and, eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [keeper, duplicate] = await db
			.insert(events)
			.values([
				{ title: 'Keeper ' + marker, slug: 'keeper-' + marker },
				{ title: 'Duplicate ' + marker, slug: 'duplicate-' + marker }
			])
			.returning({ id: events.id });
		const [shared, onlyDuplicate] = await db
			.insert(eventLists)
			.values([
				{ title: 'Shared', slug: 'shared-' + marker },
				{ title: 'Only duplicate', slug: 'only-' + marker }
			])
			.returning({ id: eventLists.id });
		const userId = crypto.randomUUID();
		const otherUserId = crypto.randomUUID();
		await db.insert(user).values([
			{ id: userId, name: 'Saver', email: userId + '@example.test' },
			{ id: otherUserId, name: 'Other', email: otherUserId + '@example.test' }
		]);
		let canonicalId: string | undefined;
		try {
			await db.insert(eventListItems).values([
				{ listId: shared.id, eventId: keeper.id },
				{ listId: shared.id, eventId: duplicate.id },
				{ listId: onlyDuplicate.id, eventId: duplicate.id }
			]);
			await db.insert(bookmarks).values([
				{ userId, itemType: 'event', itemId: keeper.id },
				{ userId, itemType: 'event', itemId: duplicate.id },
				{ userId: otherUserId, itemType: 'event', itemId: duplicate.id }
			]);
			const [canonical] = await db
				.insert(canonicalRecords)
				.values({ coil: 'events', publishedRecordId: duplicate.id, canonicalTitle: marker })
				.returning({ id: canonicalRecords.id });
			canonicalId = canonical.id;
			await db.insert(recordLinks).values({
				coil: 'events',
				publishedRecordId: duplicate.id,
				canonicalRecordId: canonical.id,
				url: 'https://example.test/' + marker,
				role: 'detail_page'
			});
			await db
				.insert(eventSlugRedirects)
				.values({ fromSlug: 'older-' + marker, toSlug: 'duplicate-' + marker });

			const result = await mergeEvents(keeper.id, [duplicate.id]);
			expect(result?.event.id).toBe(keeper.id);

			const items = await db
				.select({ listId: eventListItems.listId })
				.from(eventListItems)
				.where(eq(eventListItems.eventId, keeper.id));
			expect(items.map((row) => row.listId).sort()).toEqual([shared.id, onlyDuplicate.id].sort());
			const saves = await db
				.select({ userId: bookmarks.userId })
				.from(bookmarks)
				.where(and(eq(bookmarks.itemType, 'event'), eq(bookmarks.itemId, keeper.id)));
			expect(saves.map((row) => row.userId).sort()).toEqual([userId, otherUserId].sort());
			const [record] = await db
				.select({ publishedRecordId: canonicalRecords.publishedRecordId })
				.from(canonicalRecords)
				.where(eq(canonicalRecords.id, canonical.id));
			expect(record?.publishedRecordId).toBe(keeper.id);
			const links = await db
				.select({ id: recordLinks.id })
				.from(recordLinks)
				.where(eq(recordLinks.publishedRecordId, keeper.id));
			expect(links).toHaveLength(1);
			expect(await getRedirectToSlug('duplicate-' + marker)).toBe('keeper-' + marker);
			expect(await getRedirectToSlug('older-' + marker)).toBe('keeper-' + marker);
		} finally {
			await db
				.delete(eventSlugRedirects)
				.where(inArray(eventSlugRedirects.fromSlug, ['older-' + marker, 'duplicate-' + marker]));
			if (canonicalId)
				await db.delete(canonicalRecords).where(eq(canonicalRecords.id, canonicalId));
			await db
				.delete(recordLinks)
				.where(inArray(recordLinks.publishedRecordId, [keeper.id, duplicate.id]));
			await db.delete(bookmarks).where(inArray(bookmarks.userId, [userId, otherUserId]));
			await db.delete(eventLists).where(inArray(eventLists.id, [shared.id, onlyDuplicate.id]));
			await db.delete(events).where(inArray(events.id, [keeper.id, duplicate.id]));
			await db.delete(user).where(inArray(user.id, [userId, otherUserId]));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'does not delete the kept event when it is also listed as a duplicate',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		const { mergeEvents } = await import('$lib/server/events');
		const { eq } = await import('drizzle-orm');
		const [keeper] = await db
			.insert(events)
			.values({ title: 'Self merge', slug: 'self-' + crypto.randomUUID() })
			.returning({ id: events.id });
		try {
			const result = await mergeEvents(keeper.id, [keeper.id]);
			expect(result?.event.id).toBe(keeper.id);
		} finally {
			await db.delete(events).where(eq(events.id, keeper.id));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'moves series children of the duplicate to the kept event',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		const { mergeEvents } = await import('$lib/server/events');
		const { eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [keeper, duplicate] = await db
			.insert(events)
			.values([
				{ title: 'Series keeper ' + marker, slug: 'series-keeper-' + marker },
				{ title: 'Series duplicate ' + marker, slug: 'series-duplicate-' + marker }
			])
			.returning({ id: events.id });
		const [child] = await db
			.insert(events)
			.values({
				title: 'Session ' + marker,
				slug: 'session-' + marker,
				parentEventId: duplicate.id
			})
			.returning({ id: events.id });
		try {
			await mergeEvents(keeper.id, [duplicate.id]);
			const [row] = await db
				.select({ parentEventId: events.parentEventId })
				.from(events)
				.where(eq(events.id, child.id));
			expect(row?.parentEventId).toBe(keeper.id);
		} finally {
			await db.delete(events).where(inArray(events.id, [keeper.id, duplicate.id, child.id]));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'never makes the kept event its own parent when it was a child of the duplicate',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		const { mergeEvents } = await import('$lib/server/events');
		const { eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [series] = await db
			.insert(events)
			.values({ title: 'Festival ' + marker, slug: 'festival-' + marker })
			.returning({ id: events.id });
		const [duplicate] = await db
			.insert(events)
			.values({
				title: 'Day one ' + marker,
				slug: 'day-one-' + marker,
				parentEventId: series.id
			})
			.returning({ id: events.id });
		const [keeper] = await db
			.insert(events)
			.values({
				title: 'Day one again ' + marker,
				slug: 'day-one-again-' + marker,
				parentEventId: duplicate.id
			})
			.returning({ id: events.id });
		try {
			await mergeEvents(keeper.id, [duplicate.id]);
			const [row] = await db
				.select({ parentEventId: events.parentEventId })
				.from(events)
				.where(eq(events.id, keeper.id));
			expect(row?.parentEventId).not.toBe(keeper.id);
			expect(row?.parentEventId).toBe(series.id);
		} finally {
			await db.delete(events).where(inArray(events.id, [series.id, duplicate.id, keeper.id]));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'refuses a merge that would put an event inside its own series, changing nothing',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		const { mergeEvents } = await import('$lib/server/events');
		const { inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [root] = await db
			.insert(events)
			.values({ title: 'Root ' + marker, slug: 'root-' + marker })
			.returning({ id: events.id });
		const [middle] = await db
			.insert(events)
			.values({ title: 'Middle ' + marker, slug: 'middle-' + marker, parentEventId: root.id })
			.returning({ id: events.id });
		const [grandchild] = await db
			.insert(events)
			.values({
				title: 'Grandchild ' + marker,
				slug: 'grandchild-' + marker,
				parentEventId: middle.id
			})
			.returning({ id: events.id });
		const ids = [root.id, middle.id, grandchild.id];
		const parents = async () =>
			Object.fromEntries(
				(
					await db
						.select({ id: events.id, parentEventId: events.parentEventId })
						.from(events)
						.where(inArray(events.id, ids))
				).map((row) => [row.id, row.parentEventId])
			);
		try {
			const before = await parents();
			// Keep the grandchild, merge the root away: the middle event would become the
			// grandchild's child while the grandchild still sits under it.
			await expect(mergeEvents(grandchild.id, [root.id])).rejects.toThrow(/own series/);
			expect(await parents()).toEqual(before);
		} finally {
			await db.update(events).set({ parentEventId: null }).where(inArray(events.id, ids));
			await db.delete(events).where(inArray(events.id, ids));
		}
	}
);

// Review 4, Series: two parent changes at once must not each pass the ancestry check.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'a parent change made while another is committing sees it and refuses the loop',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		const { SeriesCycleError, updateEvent } = await import('$lib/server/events');
		const { eq, inArray, sql } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [a, b] = await db
			.insert(events)
			.values([
				{ title: 'A ' + marker, slug: 'a-' + marker },
				{ title: 'B ' + marker, slug: 'b-' + marker }
			])
			.returning({ id: events.id });
		try {
			let release!: () => void;
			const held = new Promise<void>((resolve) => (release = resolve));
			let started!: () => void;
			const isStarted = new Promise<void>((resolve) => (started = resolve));
			// Another editor's save: B goes under A, checked under the series lock, not yet committed.
			const first = db.transaction(async (tx) => {
				await tx.execute(sql`select pg_advisory_xact_lock(hashtext('events:series'))`);
				await tx.update(events).set({ parentEventId: a.id }).where(eq(events.id, b.id));
				started();
				await held;
			});
			await isStarted;
			const second = updateEvent(a.id, { parentEventId: b.id }).then(
				() => 'saved',
				(error: unknown) => error
			);
			await new Promise((resolve) => setTimeout(resolve, 200));
			release();
			await first;
			expect(await second).toBeInstanceOf(SeriesCycleError);
			const [row] = await db
				.select({ parent: events.parentEventId })
				.from(events)
				.where(eq(events.id, a.id));
			expect(row.parent).toBeNull();
		} finally {
			await db
				.update(events)
				.set({ parentEventId: null })
				.where(inArray(events.id, [a.id, b.id]));
			await db.delete(events).where(inArray(events.id, [a.id, b.id]));
		}
	}
);

// Review 5, P3 (reconciliation item 13): a new event saved with a parent that a merge removed
// meanwhile kept the removed id, since creation took no lock and the column has no foreign key.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'a new event whose parent is merged away while it saves is refused, not left dangling',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		const { createEvent, SeriesCycleError } = await import('$lib/server/events');
		const { eq, like, sql } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [parent] = await db
			.insert(events)
			.values({ title: 'Parent ' + marker, slug: 'parent-' + marker })
			.returning({ id: events.id });
		try {
			let release!: () => void;
			const held = new Promise<void>((resolve) => (release = resolve));
			let started!: () => void;
			const isStarted = new Promise<void>((resolve) => (started = resolve));
			// A merge removing the parent, under the series lock, not yet committed.
			const merge = db.transaction(async (tx) => {
				await tx.execute(sql`select pg_advisory_xact_lock(hashtext('events:series'))`);
				await tx.delete(events).where(eq(events.id, parent.id));
				started();
				await held;
			});
			await isStarted;
			const created = createEvent({
				title: 'Child ' + marker,
				parentEventId: parent.id,
				status: 'draft',
				source: 'admin'
			}).then(
				() => 'saved',
				(error: unknown) => error
			);
			await new Promise((resolve) => setTimeout(resolve, 200));
			release();
			await merge;
			expect(await created).toBeInstanceOf(SeriesCycleError);
			const rows = await db
				.select({ id: events.id })
				.from(events)
				.where(like(events.title, `Child ${marker}`));
			expect(rows).toEqual([]);
		} finally {
			await db.delete(events).where(like(events.title, `% ${marker}`));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'an event cannot be moved under a parent that no longer exists',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		const { SeriesCycleError, updateEvent } = await import('$lib/server/events');
		const { eq } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [child] = await db
			.insert(events)
			.values({ title: 'Child ' + marker, slug: 'child-' + marker })
			.returning({ id: events.id });
		try {
			await expect(
				updateEvent(child.id, { parentEventId: crypto.randomUUID() })
			).rejects.toBeInstanceOf(SeriesCycleError);
			const [row] = await db
				.select({ parent: events.parentEventId })
				.from(events)
				.where(eq(events.id, child.id));
			expect(row.parent).toBeNull();
		} finally {
			await db.delete(events).where(eq(events.id, child.id));
		}
	}
);

// Review 5 round 2: clone and delete changed series links without the series lock, so a clone
// could copy a parent a merge was removing, and a delete could strand its children.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'a clone made while a merge moves its source copies the new parent, not the removed one',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		const { cloneEvent } = await import('$lib/server/events');
		const { eq, like, sql } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [keeper, duplicate] = await db
			.insert(events)
			.values([
				{ title: 'Keeper ' + marker, slug: 'keeper-' + marker },
				{ title: 'Duplicate ' + marker, slug: 'duplicate-' + marker }
			])
			.returning({ id: events.id });
		const [source] = await db
			.insert(events)
			.values({ title: 'Source ' + marker, slug: 'source-' + marker, parentEventId: duplicate.id })
			.returning({ id: events.id });
		try {
			let release!: () => void;
			const held = new Promise<void>((resolve) => (release = resolve));
			let started!: () => void;
			const isStarted = new Promise<void>((resolve) => (started = resolve));
			// A merge moving the source under the kept event and removing the duplicate.
			const merge = db.transaction(async (tx) => {
				await tx.execute(sql`select pg_advisory_xact_lock(hashtext('events:series'))`);
				await tx.update(events).set({ parentEventId: keeper.id }).where(eq(events.id, source.id));
				await tx.delete(events).where(eq(events.id, duplicate.id));
				started();
				await held;
			});
			await isStarted;
			const cloned = cloneEvent(source.id);
			await new Promise((resolve) => setTimeout(resolve, 200));
			release();
			await merge;
			expect((await cloned)?.parentEventId).toBe(keeper.id);
		} finally {
			await db.delete(events).where(like(events.title, `% ${marker}`));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'deleting a parent hands its children to its own parent, even while one is being added',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		const { bulkDeleteEvents, deleteEvent } = await import('$lib/server/events');
		const { inArray, like, sql } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [top] = await db
			.insert(events)
			.values({ title: 'Top ' + marker, slug: 'top-' + marker })
			.returning({ id: events.id });
		const [middle, other] = await db
			.insert(events)
			.values([
				{ title: 'Middle ' + marker, slug: 'middle-' + marker, parentEventId: top.id },
				{ title: 'Other ' + marker, slug: 'other-' + marker }
			])
			.returning({ id: events.id });
		const [child, otherChild] = await db
			.insert(events)
			.values([
				{ title: 'Child ' + marker, slug: 'child-' + marker, parentEventId: middle.id },
				{ title: 'Other child ' + marker, slug: 'other-child-' + marker, parentEventId: other.id }
			])
			.returning({ id: events.id });
		const parents = async (ids: string[]) =>
			(
				await db
					.select({ id: events.id, parent: events.parentEventId })
					.from(events)
					.where(inArray(events.id, ids))
			).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
		try {
			expect(await bulkDeleteEvents([middle.id])).toBe(1);
			expect(await parents([child.id])).toEqual([{ id: child.id, parent: top.id }]);

			let release!: () => void;
			const held = new Promise<void>((resolve) => (release = resolve));
			let started!: () => void;
			const isStarted = new Promise<void>((resolve) => (started = resolve));
			// A guarded create adding a child to `other`, not yet committed.
			const create = db.transaction(async (tx) => {
				await tx.execute(sql`select pg_advisory_xact_lock(hashtext('events:series'))`);
				await tx.insert(events).values({
					title: 'Late child ' + marker,
					slug: 'late-child-' + marker,
					parentEventId: other.id
				});
				started();
				await held;
			});
			await isStarted;
			const deleted = deleteEvent(other.id);
			await new Promise((resolve) => setTimeout(resolve, 200));
			release();
			await create;
			expect(await deleted).toBe(true);
			const left = await db
				.select({ parent: events.parentEventId })
				.from(events)
				.where(like(events.title, `% child ${marker}`));
			expect(left).toEqual([{ parent: null }, { parent: null }]);
			expect(await parents([otherChild.id])).toEqual([{ id: otherChild.id, parent: null }]);
		} finally {
			await db.delete(events).where(like(events.title, `% ${marker}`));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'fills in a missing date, and never merges a published event into one that is not',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		const { mergeEvents } = await import('$lib/server/events');
		const { PublicationError } = await import('$lib/server/publication');
		const { eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const startDate = new Date('2029-04-02T17:00:00Z');
		const endDate = new Date('2029-04-02T19:00:00Z');
		const added = await db
			.insert(events)
			.values([
				{ title: 'Live ' + marker, slug: 'live-' + marker, status: 'published' },
				{
					title: 'Dated ' + marker,
					slug: 'dated-' + marker,
					status: 'pending',
					startDate,
					endDate,
					timezone: 'America/Los_Angeles'
				}
			])
			.returning({ id: events.id });
		const [live, dated] = added.map(({ id }) => id);
		try {
			await expect(mergeEvents(dated, [live])).rejects.toBeInstanceOf(PublicationError);

			// Rejected or cancelled by someone else while the page was open.
			for (const status of ['rejected', 'cancelled']) {
				await db.update(events).set({ status }).where(eq(events.id, live));
				await expect(mergeEvents(live, [dated])).rejects.toBeInstanceOf(PublicationError);
			}
			expect(await db.select().from(events).where(eq(events.id, dated))).toHaveLength(1);

			// Rejected while the merge is starting: the merge waits for that answer, then refuses.
			await db.update(events).set({ status: 'published' }).where(eq(events.id, live));
			let merge!: Promise<unknown>;
			await db.transaction(async (tx) => {
				await tx.update(events).set({ status: 'rejected' }).where(eq(events.id, live));
				merge = mergeEvents(live, [dated]).catch((error: unknown) => error);
				await new Promise((resolve) => setTimeout(resolve, 200));
			});
			expect(await merge).toBeInstanceOf(PublicationError);
			await db.update(events).set({ status: 'published' }).where(eq(events.id, live));

			expect((await mergeEvents(live, [dated]))?.event).toMatchObject({
				id: live,
				status: 'published',
				startDate: startDate.toISOString(),
				endDate: endDate.toISOString(),
				timezone: 'America/Los_Angeles'
			});
		} finally {
			await db.delete(events).where(inArray(events.id, [live, dated]));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'fills in every detail the kept event lacks and moves homepage picks to it',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, organizations, siteSettings, venues } = await import('$lib/server/db/schema');
		const { mergeEvents } = await import('$lib/server/events');
		const { getSetting, setSetting } = await import('$lib/server/settings');
		const { eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const key = 'homepage_config_draft';
		const before = await getSetting(key);
		const [organization] = await db
			.insert(organizations)
			.values({ name: 'Host ' + marker, slug: 'host-' + marker })
			.returning({ id: organizations.id });
		const [venue] = await db
			.insert(venues)
			.values({ name: 'Hall ' + marker, slug: 'hall-' + marker })
			.returning({ id: venues.id });
		const details = {
			description: '<p>Songs</p>',
			location: 'Hall',
			address: '1 Main Street',
			region: 'Bay Area',
			type: 'Festival',
			types: ['Festival', 'Arts'],
			tags: ['music'],
			audience: 'Everyone',
			eventUrl: 'https://example.test/event',
			imageUrl: 'https://example.test/a.jpg',
			imageUrls: ['https://example.test/b.jpg'],
			organizationId: organization.id,
			venueId: venue.id,
			hostOrg: 'Host',
			registrationUrl: 'https://example.test/register',
			registrationDeadline: new Date('2099-05-01T07:00:00Z'),
			waitlistUrl: 'https://example.test/wait',
			eventFormat: 'hybrid',
			virtualEventUrl: 'https://example.test/watch',
			doorsOpenAt: new Date('2099-06-01T17:00:00Z'),
			capacity: 50,
			// Its sign-up link would otherwise read as open.
			soldOut: true,
			ageRestriction: '18+',
			accessibilityNotes: 'Ramp',
			contactEmail: 'a@example.test',
			contactName: 'A',
			contactPhone: '555'
		};
		const [keeper, duplicate, second] = await db
			.insert(events)
			.values([
				// It has its own price, so no part of the duplicate's price joins it.
				{ title: 'Kept', slug: 'kept-' + marker, cost: 'Free', region: ' ', adminNotes: 'One' },
				{ title: 'Copy', slug: 'copy-' + marker, ...details, priceMin: 20, adminNotes: 'Two' },
				{ title: 'Copy 2', slug: 'copy-2-' + marker, region: 'Later', capacity: 9 }
			])
			.returning({ id: events.id });
		const pick = ({ id }: { id: string }) => ({ coil: 'events', itemId: id, title: 'Old name' });
		try {
			await setSetting(
				key,
				JSON.stringify({
					sections: [
						{ items: [pick(duplicate), pick(keeper), { ...pick(keeper), itemId: 'other' }] },
						{ children: [{ items: [pick(second)] }], excludedIds: [duplicate.id] }
					]
				})
			);
			await mergeEvents(keeper.id, [duplicate.id, second.id]);
			const [row] = await db.select().from(events).where(eq(events.id, keeper.id));
			expect(row).toMatchObject({ ...details, title: 'Kept', cost: 'Free', priceMin: null });
			expect(row.adminNotes).toBe('One\n\nTwo');
			expect(JSON.parse((await getSetting(key))!)).toEqual({
				sections: [
					{
						items: [
							{ ...pick(keeper), title: 'Kept' },
							{ ...pick(keeper), itemId: 'other' }
						]
					},
					{
						children: [{ items: [{ ...pick(keeper), title: 'Kept' }] }],
						excludedIds: [duplicate.id]
					}
				]
			});
		} finally {
			if (before === null) await db.delete(siteSettings).where(eq(siteSettings.key, key));
			else await setSetting(key, before);
			await db.delete(events).where(inArray(events.id, [keeper.id, duplicate.id, second.id]));
			await db.delete(venues).where(eq(venues.id, venue.id));
			await db.delete(organizations).where(eq(organizations.id, organization.id));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'keeps a merged event public, featured and in its series, and tells the person who sent it in',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, notifications, user } = await import('$lib/server/db/schema');
		const { mergeEvents } = await import('$lib/server/events');
		const { eq, inArray, like } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const other = crypto.randomUUID();
		const event = (name: string, values: Partial<typeof events.$inferInsert> = {}) => ({
			title: name + ' ' + marker,
			slug: name.toLowerCase() + '-' + marker,
			status: 'published' as const,
			...values
		});
		await db.insert(user).values({ id: marker, name: 'Member', email: marker + '@example.test' });
		try {
			const [series] = await db.insert(events).values(event('Series')).returning();
			const [kept, live, sent, waiting, sentToo] = await db
				.insert(events)
				.values([
					event('Kept', { unlisted: true }),
					event('Live', { featured: true, parentEventId: series.id }),
					event('Sent', { status: 'pending', submittedById: marker }),
					event('Waiting', { status: 'pending' }),
					event('Later', { status: 'pending', submittedById: marker })
				])
				.returning();
			// The first duplicate's parent is merged away and has none itself; the next one's stays.
			const [root] = await db.insert(events).values(event('Root')).returning();
			const [part] = await db
				.insert(events)
				.values(event('Part', { parentEventId: root.id }))
				.returning();
			await mergeEvents(kept.id, [part.id, root.id, live.id, sent.id]);
			const [row] = await db.select().from(events).where(eq(events.id, kept.id));
			expect(row).toMatchObject({
				unlisted: false,
				featured: true,
				parentEventId: series.id,
				submittedById: null
			});
			const notices = () => db.select().from(notifications).where(eq(notifications.userId, marker));
			expect(await notices()).toMatchObject([
				{ title: 'Your event was already listed', link: '/events/' + kept.slug }
			]);

			// Not decided yet, so the member hears about it later.
			await mergeEvents(waiting.id, [sentToo.id]);
			const [open] = await db.select().from(events).where(eq(events.id, waiting.id));
			expect(open.submittedById).toBe(marker);
			expect(await notices()).toHaveLength(1);

			// Someone else sent it in first and hears the decision, so this member hears about that.
			await db.insert(user).values({ id: other, name: 'Other', email: other + '@example.test' });
			const [first, again] = await db
				.insert(events)
				.values([
					event('First', { status: 'pending', submittedById: other }),
					event('Again', { status: 'pending', submittedById: marker })
				])
				.returning();
			await mergeEvents(first.id, [again.id]);
			expect((await notices()).map((row) => row.message)).toContain(
				`“${again.title}” was combined with another submission that is waiting for review.`
			);

			// Taking over a parent that sits under the kept event would loop, so it takes none.
			const [child] = await db
				.insert(events)
				.values(event('Child', { parentEventId: series.id }))
				.returning();
			const [below] = await db
				.insert(events)
				.values(event('Below', { parentEventId: child.id }))
				.returning();
			await mergeEvents(series.id, [below.id]);
			const [top] = await db.select().from(events).where(eq(events.id, series.id));
			expect(top.parentEventId).toBeNull();
		} finally {
			await db.delete(events).where(like(events.slug, '%' + marker));
			await db.delete(user).where(inArray(user.id, [marker, other]));
		}
	}
);
