import { queryEventsForHomepage } from '$lib/server/events';
import { queryFundingForHomepage } from '$lib/server/funding';
import { queryJobsForHomepage } from '$lib/server/jobs';
import { queryResourcesForHomepage } from '$lib/server/toolbox';
import { queryBusinessesForHomepage } from '$lib/server/red-pages';
import {
	getHomepageConfig,
	getHomepageDraftConfig,
	resolveFeaturedItems,
	DEFAULT_CONFIG,
	type HomepageItem,
	type HomepageSectionConfig
} from '$lib/server/homepage';
import { homepageSectionShows } from '$lib/data/homepage';
import { listingCard } from '$lib/server/listing-cards';
import { hasPrivilegedUser } from '$lib/server/access-control';
import { isIndexableBrowseRequest } from '$lib/server/seo';
import type { PageServerLoad } from './$types';

async function fetchSectionItems(s: HomepageSectionConfig): Promise<HomepageItem[]> {
	const opts = {
		limit: s.limit,
		sortBy: s.sortBy,
		sortDir: s.sortDir,
		futureOnly: s.futureOnly,
		excludedIds: s.excludedIds,
		searchQuery: s.searchQuery
	};
	switch (s.source) {
		case 'featured':
			return s.items?.length ? resolveFeaturedItems(s.items) : [];
		case 'events':
			return queryEventsForHomepage(opts);
		case 'funding':
			return queryFundingForHomepage(opts);
		case 'jobs':
			return queryJobsForHomepage(opts);
		case 'toolbox':
			return queryResourcesForHomepage(opts);
		case 'redpages':
			return queryBusinessesForHomepage(opts);
		case 'container':
		case 'richtext':
		case 'image':
			return [];
	}
}

export const load: PageServerLoad = async ({ url, locals }) => {
	const draftPreview =
		url.searchParams.get('preview') === 'draft' && hasPrivilegedUser(locals.user);
	const config = await (draftPreview ? getHomepageDraftConfig() : getHomepageConfig()).catch(
		() => DEFAULT_CONFIG
	);
	const visibleSections = config.sections.filter((s) => s.visible);

	const sections = visibleSections.flatMap((section) =>
		section.source === 'container' ? (section.children ?? []).filter((c) => c.visible) : [section]
	);
	const entries = await Promise.all(
		sections.map(async (section) => {
			const items = await fetchSectionItems(section).catch(() => []);
			return [section.id, items.map((item) => listingCard(item.coil, item))] as const;
		})
	);
	const sectionData = Object.fromEntries(entries);

	return {
		origin: url.origin,
		draftPreview,
		accountDeleted: url.searchParams.has('accountDeleted') && !locals.user,
		seoIndexable: !draftPreview && isIndexableBrowseRequest(url),
		sections: visibleSections
			.filter((section) => homepageSectionShows(section, sectionData))
			.map((section) => ({
				...section,
				children: section.children?.filter((child) => homepageSectionShows(child, sectionData))
			})),
		sectionData
	};
};
