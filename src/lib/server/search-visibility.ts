/**
 * Whether a content item belongs in the public search index. Unlisted items are
 * reachable by direct link only, so they stay out of search like drafts do.
 */
export function isPublicSearchItem(item: {
	status?: string | null;
	unlisted?: boolean | null;
}): boolean {
	return item.status === 'published' && !item.unlisted;
}
