import { rewriteLegacyLocalObjectStorageUrl } from '$lib/config/public-assets-core';
import type { CollectionItem } from './wordpress-homepage';
export function decodeCollectionItems(raw: unknown): CollectionItem[] | null {
	if (!Array.isArray(raw) || raw.length > 20) return null;
	const seen = new Set<string>();
	for (const item of raw) {
		if (
			!item ||
			typeof item !== 'object' ||
			typeof item.id !== 'string' ||
			!/^[a-f0-9-]{36}$/i.test(item.id) ||
			seen.has(item.id) ||
			!['events', 'jobs', 'funding'].includes(item.kind)
		)
			return null;
		seen.add(item.id);
		for (const key of ['slug', 'title', 'excerpt', 'imageUrl', 'organization', 'date'])
			if (typeof item[key] !== 'string' || item[key].length > 2048) return null;
		if (
			!item.slug ||
			!item.title ||
			(item.imageUrl && !/^https?:\/\/[^\s]+$/i.test(item.imageUrl)) ||
			(item.date && !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) ||
			typeof item.featured !== 'boolean'
		)
			return null;
	}
	return raw;
}
export function collectionDate(item: CollectionItem): string {
	if (!item.date) return item.kind === 'events' ? 'Date to be announced' : 'Open deadline';
	const date = new Date(item.date + 'T12:00:00Z');
	if (!Number.isFinite(date.getTime())) return '';
	const label = new Intl.DateTimeFormat('en-US', {
		month: 'short',
		day: 'numeric',
		year: 'numeric',
		timeZone: 'UTC'
	}).format(date);
	return item.kind === 'events' ? label : 'Apply by ' + label;
}

export function collectionImage(url: string, baseUrl: string): string {
	return rewriteLegacyLocalObjectStorageUrl(url, { baseUrl: baseUrl || undefined }) ?? url;
}
