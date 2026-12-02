import type { EventItem } from '$lib/data/kb';
import { getEventTypeTags } from '$lib/utils/format';

export type EventTypeGroup = { id: string; label: string; tags: readonly string[] };
export type EventOptions = { typeGroups: EventTypeGroup[] };

/** Keep historical or newly imported types filterable even before their backfill. */
export function completeEventTypeGroups(events: EventItem[], groups: readonly EventTypeGroup[]) {
	const result = [...groups];
	const known = new Set(groups.flatMap((group) => [...group.tags]));
	for (const event of events) {
		for (const label of getEventTypeTags(event)) {
			if (known.has(label)) continue;
			known.add(label);
			result.push({ id: `legacy:${label}`, label, tags: [label] });
		}
	}
	return result;
}

export function eventAudiences(event: Pick<EventItem, 'audience' | 'audiences'>): string[] {
	return [...new Set(event.audiences ?? (event.audience ? [event.audience] : []))];
}

export function eventMatchesTypeSelection(
	event: EventItem,
	selected: string[],
	groups: readonly EventTypeGroup[]
) {
	if (!selected.length) return true;
	const tags = getEventTypeTags(event);
	return selected.some((label) => {
		const group = groups.find((candidate) => candidate.label === label);
		return group ? tags.some((tag) => group.tags.includes(tag)) : tags.includes(label);
	});
}

export function eventAudienceCounts(events: EventItem[]): Record<string, number> {
	const counts: Record<string, number> = Object.create(null);
	for (const event of events) {
		for (const audience of eventAudiences(event)) counts[audience] = (counts[audience] ?? 0) + 1;
	}
	return counts;
}
