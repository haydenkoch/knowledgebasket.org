import type { sources } from '$lib/server/db/schema';

const settings = [
	'name',
	'description',
	'sourceUrl',
	'homepageUrl',
	'coils',
	'ingestionMethod',
	'sourceCategory',
	'adapterType',
	'adapterConfig',
	'adapterVersion',
	'fetchCadence',
	'fetchUrl',
	'stewardNotes',
	'ownerUserId',
	'attributionRequired',
	'attributionText',
	'reviewRequired',
	'autoApprove',
	'autoApplyUpdates',
	'quarantined',
	'quarantineReason',
	'confidenceScore',
	'riskProfile',
	'dedupeStrategies',
	'dedupeConfig',
	'qaNotes'
] as const;

/**
 * What staff set on a source, as text to compare. A source's updated time moves with every
 * check, so it cannot show whether another person changed the settings; this can.
 */
export function settingsText(
	source: Pick<typeof sources.$inferSelect, (typeof settings)[number]>,
	tags: { tagKey: string; tagValue: string }[]
): string {
	return JSON.stringify([
		settings.map((name) => source[name]),
		tags.map(({ tagKey, tagValue }) => [tagKey, tagValue])
	]);
}
