import type { EventItem, FundingItem } from '$lib/data/kb';

export const HOMEPAGE_STAT_LABELS = {
	events: 'Events',
	funding: 'Funding',
	jobs: 'Jobs',
	redpages: 'Red Page Businesses',
	toolbox: 'Toolbox Resources'
} as const;
export type HomepageStatKind = keyof typeof HOMEPAGE_STAT_LABELS;
export const HOMEPAGE_STAT_KINDS = Object.keys(HOMEPAGE_STAT_LABELS) as HomepageStatKind[];
export type HomepageHeroAppearance = {
	imagePositionX: number;
	imagePositionY: number;
	overlayOpacity: number;
	showPattern: boolean;
	patternX: number;
	patternY: number;
	patternScale: number;
	patternOpacity: number;
};
export type HomepageHero = {
	eyebrow: string;
	title: string;
	description: string;
	imageUrl: string;
	palette: 'home' | 'funding' | 'jobs' | 'toolbox';
	showStats: boolean;
	statKinds: HomepageStatKind[];
	searchMode: 'attached' | 'separate';
} & HomepageHeroAppearance;
export type HomepageSearch = {
	heading: string;
	description: string;
	placeholder: string;
	width: 'compact' | 'standard' | 'wide';
	background: 'muted' | 'plain';
};
export type HomepageCollection = {
	heading: string;
	description: string;
	limit: number;
	layout: 'cards' | 'list';
	searchQuery: string;
	futureOnly: boolean;
	featuredOnly: boolean;
};
export type HomepageOrganization = {
	id: string;
	slug: string;
	name: string;
	description: string;
	logoUrl: string;
};
export type CollectionKind = 'events' | 'jobs' | 'funding';
export type CollectionReference = { kind: CollectionKind; recordId: string };
export type CollectionItem = {
	id: string;
	kind: CollectionKind;
	slug: string;
	title: string;
	excerpt: string;
	imageUrl: string;
	organization: string;
	date: string;
	featured: boolean;
};
export type MixedCollection = {
	heading: string;
	description: string;
	mode: 'auto' | 'manual' | 'hybrid';
	kinds: CollectionKind[];
	query: string;
	limit: number;
	sort: 'soonest' | 'newest' | 'title';
	futureOnly: boolean;
	featuredOnly: boolean;
	layout: 'grid' | 'rows' | 'featured' | 'split' | 'tiles';
	columns: number;
	showImage: boolean;
	showExcerpt: boolean;
	showDate: boolean;
	showOrganization: boolean;
	tone: 'plain' | 'muted' | 'brand';
	density: 'compact' | 'comfortable' | 'spacious';
	imagePositionX: number;
	imagePositionY: number;
};
export type WordPressHomepageBlock =
	| {
			id: string;
			type: 'collection';
			attributes: MixedCollection;
			references: CollectionReference[];
			items: CollectionItem[];
	  }
	| { id: string; type: 'hero'; attributes: HomepageHero }
	| { id: string; type: 'search'; attributes: HomepageSearch }
	| { id: string; type: 'events'; attributes: HomepageCollection; items?: EventItem[] }
	| { id: string; type: 'funding'; attributes: HomepageCollection; items?: FundingItem[] }
	| {
			id: string;
			type: 'organization';
			attributes: { heading: string; description: string; organizationId: string };
			organization?: HomepageOrganization | null;
	  }
	| { id: string; type: 'content'; html: string };
export type WordPressHomepage = { blocks: WordPressHomepageBlock[] };
export type HomepageCounts = Record<'events' | 'funding' | 'jobs' | 'redpages' | 'toolbox', number>;

// Browser-safe defaults. The PHP block schema remains the persisted contract.
export const HOMEPAGE_SEARCH_DEFAULTS: HomepageSearch = {
	heading: '',
	description:
		'Search events, funding, Red Pages vendors, jobs, and toolbox resources from one place.',
	placeholder: 'Search events, funding, businesses, jobs\u2026',
	width: 'standard',
	background: 'muted'
};
