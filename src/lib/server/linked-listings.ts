import { desc, eq, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { fundingStatusNow, jobStatusNow } from '$lib/server/content-expiry';
import { db } from '$lib/server/db';
import {
	events,
	funding,
	jobs,
	redPagesBusinesses,
	toolboxResources,
	venues
} from '$lib/server/db/schema';

const LIMIT = 100;

const listingsBy = async (
	table: typeof events | typeof funding | typeof jobs | typeof toolboxResources,
	column: PgColumn,
	id: string,
	date?: PgColumn
) =>
	(
		await db
			.select({
				id: table.id,
				name: table.title,
				status: sql<string>`${table === jobs ? jobStatusNow : table === funding ? fundingStatusNow : table.status}`,
				imageUrl: table.imageUrl,
				date: date ?? sql`null`
			})
			.from(table)
			.where(eq(column, id))
			.orderBy(
				...(date ? [sql`${date} desc nulls last`, desc(table.createdAt)] : [desc(table.createdAt)])
			)
			.limit(LIMIT)
	).map((row) => ({ ...row, status: row.status as string | null, date: row.date as Date | null }));

/** Events at this venue, latest date first. */
export async function getVenueListings(id: string) {
	return [
		{
			section: 'events',
			title: 'Events',
			items: await listingsBy(events, events.venueId, id, events.startDate)
		}
	];
}

/** Everything that names this organization, latest date first within each section. */
export async function getOrganizationListings(id: string) {
	const [eventRows, fundingRows, jobRows, businesses, resources, venueRows] = await Promise.all([
		listingsBy(events, events.organizationId, id, events.startDate),
		listingsBy(funding, funding.organizationId, id, funding.deadline),
		listingsBy(jobs, jobs.organizationId, id, jobs.applicationDeadline),
		db
			.select({
				id: redPagesBusinesses.id,
				name: redPagesBusinesses.name,
				status: redPagesBusinesses.status,
				imageUrl: redPagesBusinesses.logoUrl
			})
			.from(redPagesBusinesses)
			.where(eq(redPagesBusinesses.organizationId, id))
			.orderBy(redPagesBusinesses.name)
			.limit(LIMIT),
		listingsBy(toolboxResources, toolboxResources.organizationId, id),
		db
			.select({ id: venues.id, name: venues.name, imageUrl: venues.imageUrl })
			.from(venues)
			.where(eq(venues.organizationId, id))
			.orderBy(venues.name)
			.limit(LIMIT)
	]);
	return [
		{ section: 'events', title: 'Events', items: eventRows },
		{ section: 'funding', title: 'Funding', items: fundingRows },
		{ section: 'jobs', title: 'Jobs', items: jobRows },
		{ section: 'red-pages', title: 'Red Pages', items: businesses },
		{ section: 'toolbox', title: 'Toolbox', items: resources },
		{
			section: 'venues',
			title: 'Venues',
			items: venueRows.map((venue) => ({ ...venue, status: null }))
		}
	];
}
