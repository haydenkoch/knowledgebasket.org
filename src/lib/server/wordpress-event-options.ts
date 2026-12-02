import { env } from '$env/dynamic/private';
import { error } from '@sveltejs/kit';
import type { EventOptions } from '$lib/utils/event-options';
import { usesWordPressContent } from './wordpress-content';

export async function getEventOptions(): Promise<EventOptions | null> {
	if (!usesWordPressContent()) return null;
	const base = new URL(env.CMS_INTERNAL_URL ?? '');
	if (
		base.protocol !== 'https:' &&
		!(base.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname))
	) {
		throw error(503, 'WordPress content transport must use HTTPS.');
	}
	const response = await fetch(new URL('/wp-json/kb/v1/event-options', base), {
		redirect: 'error',
		signal: AbortSignal.timeout(5000)
	});
	if (!response.ok) throw error(503, 'WordPress event options are unavailable.');
	const data: unknown = await response.json();
	if (
		!data ||
		typeof data !== 'object' ||
		!('typeGroups' in data) ||
		!Array.isArray(data.typeGroups) ||
		!data.typeGroups.every(
			(group) =>
				group &&
				typeof group.id === 'string' &&
				typeof group.label === 'string' &&
				Array.isArray(group.tags) &&
				group.tags.every((tag: unknown) => typeof tag === 'string')
		)
	)
		throw error(503, 'Invalid WordPress event options.');
	return { typeGroups: data.typeGroups };
}
