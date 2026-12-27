import type { CoilKey, EventItem, KBData } from '$lib/data/kb';

const shared = ['id', 'coil', 'slug', 'title', 'description', 'imageUrl'] as const;

/** What the cards on the homepage and the section pages show of a listing. */
const cardFields = {
	events: [
		...shared,
		'startDate',
		'endDate',
		'type',
		'types',
		'soldOut',
		'featured',
		'location',
		'region',
		'organizationName',
		'cost',
		'priceMin',
		'priceMax',
		'pricingTiers'
	],
	funding: [
		...shared,
		'funderName',
		'fundingType',
		'applicationStatus',
		'deadline',
		'amountDescription',
		'amountMin',
		'amountMax'
	],
	redpages: [...shared, 'logoUrl', 'tribalAffiliation', 'serviceType', 'region'],
	jobs: [
		...shared,
		'employerName',
		'location',
		'region',
		'workArrangement',
		'jobType',
		'sector',
		'seniority',
		'indigenousPriority',
		'applicationDeadline',
		'openUntilFilled',
		'compensationDescription',
		'compensationMin',
		'compensationMax',
		'compensationType'
	],
	toolbox: [...shared, 'body', 'mediaType', 'category', 'sourceName', 'author', 'externalUrl']
} as const satisfies { [K in CoilKey]: readonly (keyof KBData[K][number])[] };

/** The events page filters, searches and sorts in the browser, so it needs a little more than a card. */
const eventsPageFields = [
	...cardFields.events,
	'audience',
	'eventFormat',
	'featuredOrder',
	'hostOrg',
	'isAllDay',
	'registrationDeadline'
] as const satisfies readonly (keyof EventItem)[];
export type EventsPageItem = Pick<EventItem, (typeof eventsPageFields)[number]>;

export function eventsPageItem(event: EventItem) {
	const fields: readonly string[] = eventsPageFields;
	return Object.fromEntries(
		Object.entries(event).filter(([key]) => fields.includes(key))
	) as EventsPageItem;
}

type Cards = {
	[K in CoilKey]: Pick<
		KBData[K][number],
		Extract<(typeof cardFields)[K][number], keyof KBData[K][number]>
	>;
};
export type ListingCard<K extends CoilKey = CoilKey> = Cards[K];

export function listingCard<K extends CoilKey>(coil: K, listing: KBData[K][number]) {
	const fields: readonly string[] = cardFields[coil];
	return Object.fromEntries(
		Object.entries(listing).filter(
			// A card shows the body only when there is no description.
			([key]) => fields.includes(key) && (key !== 'body' || listing.description == null)
		)
	) as ListingCard<K>;
}
