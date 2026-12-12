import type { EventItem } from '$lib/data/kb';
import { page } from '$app/state';
import { resolve } from '$app/paths';
import { replaceState } from '$app/navigation';
import {
	EVENT_COST_FILTERS,
	countEventsByCostBucket,
	eventMatchesCostFilters
} from '$lib/utils/event-pricing';
import {
	matchSearch,
	filterByFacets,
	facetCounts,
	parseEventStart,
	getEventTypeTags,
	eventMatchesTypeGroup
} from '$lib/utils/format';
const EVENTS_PAGE_SIZE = 12;

export const EVENTS_SORT_OPTIONS = [
	{ id: 'soonest', label: 'Soonest first' },
	{ id: 'latest', label: 'Latest first' },
	{ id: 'featured', label: 'Featured first' },
	{ id: 'closing', label: 'Closing soon' },
	{ id: 'alpha', label: 'Alphabetical' }
] as const;
export type EventsSortKey = (typeof EVENTS_SORT_OPTIONS)[number]['id'];

function getDefaultRange() {
	const d = new Date();
	const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
	const end = new Date(d.getFullYear(), d.getMonth() + 13, 0, 23, 59, 59, 999).getTime();
	return { start, end };
}

function parseDeadline(value: string | undefined | null): number | null {
	if (!value) return null;
	const ts = Date.parse(value);
	return Number.isNaN(ts) ? null : ts;
}

export function useEventsFiltersV2(getEvents: () => EventItem[]) {
	const events = $derived(getEvents());
	const params = $derived(page.url.searchParams);
	const { start: todayStart, end: defaultRangeEnd } = getDefaultRange();
	let searchQuery = $derived(params.get('q') ?? '');
	let regionSelect = $derived(params.getAll('region'));
	let typeSelect = $derived(params.getAll('type'));
	let costFilter = $derived(params.getAll('cost'));
	let formatSelect = $derived(params.getAll('format'));
	let audienceSelect = $derived(params.getAll('audience'));
	let sortBy = $derived(
		EVENTS_SORT_OPTIONS.find(({ id }) => id === params.get('sort'))?.id ?? 'soonest'
	);
	let featuredOnly = $derived(params.get('featured') === '1');
	let hideSoldOut = $derived(params.get('available') === '1');
	let registrationOpen = $derived(params.get('open') === '1');
	let closingThisWeek = $derived(params.get('closing') === '1');
	let rangeStart = $derived(parseDeadline(params.get('from')) ?? todayStart);
	let rangeEnd = $derived(parseDeadline(params.get('to')) ?? defaultRangeEnd);
	let sliderIndices = $state<[number, number] | null>(null);
	let pageBinding = $derived(Math.max(1, Number.parseInt(params.get('page') ?? '', 10) || 1));

	const oneWeekFromNow = $derived(todayStart + 7 * 24 * 60 * 60 * 1000);

	const eventRanges = $derived(
		events.flatMap((event) => {
			const start = parseEventStart(event.startDate);
			if (start == null) return [];
			const end = Math.max(start, parseEventStart(event.endDate) ?? start);
			return [{ event, start, end }];
		})
	);

	const dateBuckets = $derived.by(() => {
		const now = new Date();
		const buckets: { label: string; start: number; end: number; count: number }[] = [];
		for (let i = -12; i < 12; i++) {
			const y = now.getFullYear();
			const m = now.getMonth() + i;
			const monthStart = new Date(y, m, 1).getTime();
			const monthEnd = new Date(y, m + 1, 0, 23, 59, 59, 999).getTime();
			const count = eventRanges.filter(
				({ start, end }) => start <= monthEnd && end >= monthStart
			).length;
			buckets.push({
				label: new Date(y, m).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
				start: monthStart,
				end: monthEnd,
				count
			});
		}
		const maxCount = Math.max(1, ...buckets.map((b) => b.count));
		return { buckets, maxCount };
	});
	const numBuckets = $derived(dateBuckets.buckets.length);

	const dateRangeMinIx = $derived.by(() => {
		if (numBuckets === 0) return 0;
		const buckets = dateBuckets.buckets;
		for (let i = 0; i < buckets.length; i++) {
			if (rangeStart <= buckets[i].end) return i;
		}
		return numBuckets - 1;
	});
	const dateRangeMaxIx = $derived.by(() => {
		if (numBuckets === 0) return 0;
		const buckets = dateBuckets.buckets;
		for (let i = buckets.length - 1; i >= 0; i--) {
			if (rangeEnd >= buckets[i].start) return i;
		}
		return 0;
	});

	const sliderMinIx = $derived(sliderIndices?.[0] ?? dateRangeMinIx);
	const sliderMaxIx = $derived(sliderIndices?.[1] ?? dateRangeMaxIx);

	const regionCounts = $derived(facetCounts(events, 'region'));
	const audienceCounts = $derived(facetCounts(events, 'audience'));
	const costCounts = $derived(countEventsByCostBucket(events));
	const regionValues = $derived(Object.keys(regionCounts).sort());
	const audienceValues = $derived(Object.keys(audienceCounts).sort());
	const costValues = $derived(
		EVENT_COST_FILTERS.map((option) => option.id).filter((id) => (costCounts[id] ?? 0) > 0)
	);

	// ── Filter chain ──────────────────────────────────────────────────────────
	const eventsInDateRange = $derived(
		eventRanges
			.filter(
				({ event, start, end }) =>
					start <= rangeEnd &&
					end >= rangeStart &&
					matchSearch(event, searchQuery, [
						'location',
						'region',
						'type',
						'types',
						'organizationName',
						'hostOrg'
					])
			)
			.map(({ event }) => event)
	);
	const costFiltered = $derived(
		eventsInDateRange.filter((e) => eventMatchesCostFilters(e, costFilter))
	);
	const regionFiltered = $derived(filterByFacets(costFiltered, { region: regionSelect }));
	const audienceFiltered = $derived(filterByFacets(regionFiltered, { audience: audienceSelect }));
	const formatFiltered = $derived(
		formatSelect.length === 0
			? audienceFiltered
			: audienceFiltered.filter((e) => !!e.eventFormat && formatSelect.includes(e.eventFormat))
	);
	const typeTags = $derived([...new Set(events.flatMap(getEventTypeTags))].sort());
	const facetFiltered = $derived(
		typeSelect.length === 0
			? formatFiltered
			: formatFiltered.filter((e) => eventMatchesTypeGroup(e, typeSelect))
	);
	const statusFiltered = $derived(
		facetFiltered.filter((e) => {
			if (featuredOnly && !e.featured) return false;
			if (hideSoldOut && e.soldOut) return false;
			if (registrationOpen) {
				const dl = parseDeadline(e.registrationDeadline);
				if (dl != null && dl < todayStart) return false;
				if (e.soldOut) return false;
			}
			if (closingThisWeek) {
				const dl = parseDeadline(e.registrationDeadline);
				if (dl == null || dl < todayStart || dl > oneWeekFromNow) return false;
			}
			return true;
		})
	);

	// ── Derived counts (against current date range) ──────────────────────────
	const costCountsInRange = $derived(countEventsByCostBucket(eventsInDateRange));
	const regionCountsInRange = $derived(facetCounts(eventsInDateRange, 'region'));
	const audienceCountsInRange = $derived(facetCounts(eventsInDateRange, 'audience'));
	const formatCountsInRange = $derived.by(() => {
		const out: Record<string, number> = {};
		for (const e of eventsInDateRange) {
			if (!e.eventFormat) continue;
			out[e.eventFormat] = (out[e.eventFormat] ?? 0) + 1;
		}
		return out;
	});
	const costValuesVisible = $derived(
		EVENT_COST_FILTERS.map((option) => option.id).filter(
			(id) => (costCountsInRange[id] ?? 0) > 0 || costFilter.includes(id)
		)
	);
	const regionValuesVisible = $derived(
		regionValues.filter((r) => (regionCountsInRange[r] ?? 0) > 0 || regionSelect.includes(r))
	);
	const audienceValuesVisible = $derived(
		audienceValues.filter((a) => (audienceCountsInRange[a] ?? 0) > 0 || audienceSelect.includes(a))
	);
	// ── Sort ──────────────────────────────────────────────────────────────────
	const filtered = $derived.by(() => {
		const list = [...statusFiltered];
		switch (sortBy) {
			case 'latest':
				return list.sort(
					(a, b) =>
						(parseEventStart(b.startDate) ?? -Infinity) -
						(parseEventStart(a.startDate) ?? -Infinity)
				);
			case 'featured':
				return list.sort((a, b) => {
					const fa = a.featured ? 0 : 1;
					const fb = b.featured ? 0 : 1;
					if (fa !== fb) return fa - fb;
					return (
						(parseEventStart(a.startDate) ?? Infinity) - (parseEventStart(b.startDate) ?? Infinity)
					);
				});
			case 'closing':
				return list.sort((a, b) => {
					const da = parseDeadline(a.registrationDeadline) ?? Infinity;
					const db = parseDeadline(b.registrationDeadline) ?? Infinity;
					if (da !== db) return da - db;
					return (
						(parseEventStart(a.startDate) ?? Infinity) - (parseEventStart(b.startDate) ?? Infinity)
					);
				});
			case 'alpha':
				return list.sort((a, b) => a.title.localeCompare(b.title));
			case 'soonest':
			default:
				return list.sort(
					(a, b) =>
						(parseEventStart(a.startDate) ?? Infinity) - (parseEventStart(b.startDate) ?? Infinity)
				);
		}
	});
	const filteredTotal = $derived(filtered.length);
	const totalPages = $derived(Math.max(1, Math.ceil(filteredTotal / EVENTS_PAGE_SIZE)));
	const currentPage = $derived(Math.min(Math.max(1, pageBinding), totalPages));
	const paginatedList = $derived(
		filtered.slice((currentPage - 1) * EVENTS_PAGE_SIZE, currentPage * EVENTS_PAGE_SIZE)
	);

	$effect(() => {
		const url = new URL(page.url);
		const values = {
			q: searchQuery,
			region: regionSelect,
			type: typeSelect,
			cost: costFilter,
			format: formatSelect,
			audience: audienceSelect,
			sort: sortBy === 'soonest' ? '' : sortBy,
			featured: featuredOnly && '1',
			available: hideSoldOut && '1',
			open: registrationOpen && '1',
			closing: closingThisWeek && '1',
			from: rangeStart !== todayStart && new Date(rangeStart).toISOString(),
			to: rangeEnd !== defaultRangeEnd && new Date(rangeEnd).toISOString(),
			page: currentPage > 1 && String(currentPage)
		};
		for (const [key, value] of Object.entries(values)) {
			url.searchParams.delete(key);
			for (const entry of Array.isArray(value) ? value : [value]) {
				if (entry) url.searchParams.append(key, entry);
			}
		}
		if (url.search !== page.url.search)
			replaceState(resolve(url.search ? `/events?${url.searchParams}` : '/events'), page.state);
	});

	function setRangeFromIndices(minIx: number, maxIx: number) {
		const buckets = dateBuckets.buckets;
		if (!buckets.length) return;
		const min = Math.max(0, Math.min(minIx, buckets.length - 1));
		const max = Math.max(min, Math.min(maxIx, buckets.length - 1));
		rangeStart = buckets[min].start;
		rangeEnd = buckets[max].end;
	}

	function handleSliderChange(vals: number[]) {
		if (!vals || vals.length === 0) return;
		sliderIndices = [vals[0] ?? 0, vals.length > 1 ? vals[1] : vals[0]];
	}

	function handleSliderCommit(vals: number[]) {
		if (!vals || vals.length === 0) return;
		const minIx = vals[0] ?? 0;
		const maxIx = vals.length > 1 ? vals[1] : minIx;
		setRangeFromIndices(minIx, maxIx);
		sliderIndices = null;
	}

	function clearFilters() {
		pageBinding = 1;
		searchQuery = '';
		regionSelect = [];
		typeSelect = [];
		costFilter = [];
		formatSelect = [];
		audienceSelect = [];
		featuredOnly = false;
		hideSoldOut = false;
		registrationOpen = false;
		closingThisWeek = false;
		sortBy = 'soonest';
		rangeStart = todayStart;
		rangeEnd = defaultRangeEnd;
	}

	return {
		get searchQuery() {
			return searchQuery;
		},
		set searchQuery(v: string) {
			searchQuery = v;
		},
		get regionSelect() {
			return regionSelect;
		},
		set regionSelect(v: string[]) {
			regionSelect = v;
		},
		get typeSelect() {
			return typeSelect;
		},
		set typeSelect(v: string[]) {
			typeSelect = v;
		},
		get costFilter() {
			return costFilter;
		},
		set costFilter(v: string[]) {
			costFilter = v;
		},
		get formatSelect() {
			return formatSelect;
		},
		set formatSelect(v: string[]) {
			formatSelect = v;
		},
		get audienceSelect() {
			return audienceSelect;
		},
		set audienceSelect(v: string[]) {
			audienceSelect = v;
		},
		get sortBy() {
			return sortBy;
		},
		set sortBy(v: EventsSortKey) {
			sortBy = v;
		},
		get featuredOnly() {
			return featuredOnly;
		},
		set featuredOnly(v: boolean) {
			featuredOnly = v;
		},
		get hideSoldOut() {
			return hideSoldOut;
		},
		set hideSoldOut(v: boolean) {
			hideSoldOut = v;
		},
		get registrationOpen() {
			return registrationOpen;
		},
		set registrationOpen(v: boolean) {
			registrationOpen = v;
		},
		get closingThisWeek() {
			return closingThisWeek;
		},
		set closingThisWeek(v: boolean) {
			closingThisWeek = v;
		},
		get rangeStart() {
			return rangeStart;
		},
		set rangeStart(v: number) {
			rangeStart = v;
		},
		get rangeEnd() {
			return rangeEnd;
		},
		set rangeEnd(v: number) {
			rangeEnd = v;
		},
		get pageBinding() {
			return pageBinding;
		},
		set pageBinding(v: number) {
			pageBinding = v;
		},
		get todayStart() {
			return todayStart;
		},
		get defaultRangeEnd() {
			return defaultRangeEnd;
		},
		get dateBuckets() {
			return dateBuckets;
		},
		get numBuckets() {
			return numBuckets;
		},
		get sliderMinIx() {
			return sliderMinIx;
		},
		get sliderMaxIx() {
			return sliderMaxIx;
		},
		get costCountsInRange() {
			return costCountsInRange;
		},
		get regionCountsInRange() {
			return regionCountsInRange;
		},
		get audienceCountsInRange() {
			return audienceCountsInRange;
		},
		get formatCountsInRange() {
			return formatCountsInRange;
		},
		get costValuesVisible() {
			return costValuesVisible;
		},
		get regionValuesVisible() {
			return regionValuesVisible;
		},
		get audienceValuesVisible() {
			return audienceValuesVisible;
		},
		get typeTags() {
			return typeTags;
		},
		get filtered() {
			return filtered;
		},
		get filteredTotal() {
			return filteredTotal;
		},
		get totalPages() {
			return totalPages;
		},
		get currentPage() {
			return currentPage;
		},
		get paginatedList() {
			return paginatedList;
		},
		setRangeFromIndices,
		handleSliderChange,
		handleSliderCommit,
		clearFilters,
		EVENTS_PAGE_SIZE
	};
}
