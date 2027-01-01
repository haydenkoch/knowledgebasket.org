import type { AdapterConfig, ConfigValidationResult, IngestionAdapter, ParsedItem } from '../types';
import type { NormalizeResult, ParseResult, FetchResult, NormalizedEvent } from '../types';
import { normalizeUrl } from '../dedupe';
import { parseIcalEvents, type ParsedIcalEvent } from './ical-shared';
import { fetchText, selectSourceUrl, stateCode } from '../shared';

type ICalAdapterConfig = AdapterConfig & {
	startDateFilter?: string;
	endDateFilter?: string;
	categoryFilter?: string[];
	defaultTimezone?: string;
};

export const icalGenericAdapter: IngestionAdapter = {
	adapterType: 'ical_generic',
	displayName: 'Generic iCal Feed',
	supportedCoils: ['events'],

	async fetch(source): Promise<FetchResult> {
		return fetchText(selectSourceUrl(source, source.adapterConfig as ICalAdapterConfig), {
			accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5',
			timeoutMs: 15000
		});
	},

	async parse(rawContent, config): Promise<ParseResult> {
		try {
			const events = parseIcalEvents(rawContent);
			const items: ParsedItem[] = events.map((event) => ({
				fields: {
					summary: event.summary,
					description: event.description,
					location: event.location,
					url: event.url,
					attachments: event.attachments,
					...eventDates(event),
					timezone: event.timezone,
					categories: event.categories,
					recurrenceRule: event.recurrenceRule,
					isRecurring: event.isRecurring
				},
				sourceItemId: event.uid || null,
				sourceItemUrl: normalizeUrl(event.url) ?? null
			}));

			const filteredItems = filterParsedItems(items, config as ICalAdapterConfig);
			return {
				success: true,
				items: filteredItems,
				totalFound: filteredItems.length,
				errors: []
			};
		} catch (error) {
			return {
				success: false,
				items: [],
				totalFound: 0,
				errors: [
					{
						itemIndex: null,
						message: error instanceof Error ? error.message : 'Unknown parse error',
						context: 'ical.parse'
					}
				]
			};
		}
	},

	async normalize(items, coil, config): Promise<NormalizeResult> {
		if (coil !== 'events') {
			return {
				success: false,
				records: [],
				errors: [
					{
						itemIndex: 0,
						message: `Adapter ${this.adapterType} only supports the events coil`,
						field: 'coil',
						rawValue: coil
					}
				]
			};
		}

		const normalized: NormalizedEvent[] = [];
		const errors: NormalizeResult['errors'] = [];

		items.forEach((item, index) => {
			try {
				const record = normalizeEventItem(item, config as ICalAdapterConfig);
				normalized.push(record);
			} catch (error) {
				errors.push({
					itemIndex: index,
					message: error instanceof Error ? error.message : 'Unknown normalization error',
					field: null,
					rawValue: item.fields
				});
			}
		});

		return {
			success: errors.length === 0,
			records: normalized,
			errors
		};
	},

	validateConfig(config, source): ConfigValidationResult {
		const errors: string[] = [];
		const warnings: string[] = [];
		const candidateUrl =
			(typeof config.fetchUrl === 'string' && config.fetchUrl) ||
			source?.fetchUrl ||
			source?.sourceUrl;

		if (!candidateUrl) {
			errors.push('An iCal source needs a fetch URL or source URL.');
		} else {
			try {
				const parsed = new URL(candidateUrl);
				if (
					!/\.ics($|\?)/i.test(parsed.pathname) &&
					!parsed.searchParams.toString().includes('ical')
				) {
					warnings.push('The fetch URL does not look like a typical .ics endpoint.');
				}
			} catch {
				errors.push('The configured fetch URL is not a valid URL.');
			}
		}

		if (
			config.startDateFilter &&
			Number.isNaN(new Date(String(config.startDateFilter)).getTime())
		) {
			errors.push('startDateFilter must be a valid ISO date.');
		}
		if (config.endDateFilter && Number.isNaN(new Date(String(config.endDateFilter)).getTime())) {
			errors.push('endDateFilter must be a valid ISO date.');
		}

		return { valid: errors.length === 0, errors, warnings };
	}
};

function normalizeEventItem(item: ParsedItem, config: ICalAdapterConfig): NormalizedEvent {
	const title = getString(item.fields.summary) ?? 'Untitled event';
	const startDate = asIsoString(item.fields.dtstart);
	if (!startDate) throw new Error('Event is missing a valid start date');

	const endDate = asIsoString(item.fields.dtend);
	// Some calendars write an empty place as "-", or start a place with "- ".
	const location = getString(item.fields.location)?.replace(/^-(?:\s+|$)/, '') || null;
	const url = normalizeUrl(getString(item.fields.url));
	const description = getString(item.fields.description);
	const categories = asStringArray(item.fields.categories);
	const attachments = asStringArray(item.fields.attachments);
	const timezone = getString(item.fields.timezone) ?? config.defaultTimezone ?? null;
	const { city, state, zip } = parseLocation(location);
	const isVirtual = detectVirtualEvent(location, url, description);

	return {
		coil: 'events',
		title,
		description,
		url,
		organization_name: null,
		organization_id: null,
		tags: categories,
		region: state ?? null,
		image_url: attachments[0] ?? null,
		start_date: startDate,
		end_date: endDate,
		start_time: startDate,
		end_time: endDate,
		is_all_day: item.fields.allDay === true,
		timezone,
		location_name: location,
		location_address: location,
		location_city: city,
		location_state: state,
		location_zip: zip,
		is_virtual: isVirtual,
		virtual_url: isVirtual ? url : null,
		is_recurring: Boolean(item.fields.isRecurring),
		recurrence_rule: getString(item.fields.recurrenceRule),
		event_type: categories[0] ?? null,
		registration_url: null,
		cost: null
	};
}

// A date-only event is stored as its calendar day at UTC midnight with an
// inclusive last day, the form the events table uses for all-day events.
// node-ical builds date-only values at the process's local midnight, so the
// instant itself depends on the host's time zone.
function eventDates(event: ParsedIcalEvent) {
	if (!event.allDay) {
		return {
			dtstart: event.start.toISOString(),
			dtend: event.end?.toISOString() ?? null,
			allDay: false
		};
	}
	const utcDay = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
	const start = utcDay(event.start);
	const lastDay = event.end ? Math.max(start, utcDay(event.end) - 86_400_000) : start;
	return {
		dtstart: new Date(start).toISOString(),
		dtend: new Date(lastDay).toISOString(),
		allDay: true
	};
}

function filterParsedItems(items: ParsedItem[], config: ICalAdapterConfig): ParsedItem[] {
	const startFilter = config.startDateFilter ? new Date(config.startDateFilter) : null;
	const endFilter = config.endDateFilter ? new Date(config.endDateFilter) : null;
	const categoryFilter = (config.categoryFilter ?? []).map((entry) => entry.toLowerCase());

	return items.filter((item) => {
		const start = asDate(item.fields.dtstart);
		if (startFilter && start && start < startFilter) return false;
		if (endFilter && start && start > endFilter) return false;
		if (categoryFilter.length > 0) {
			const categories = asStringArray(item.fields.categories).map((entry) => entry.toLowerCase());
			if (!categories.some((entry) => categoryFilter.includes(entry))) return false;
		}
		return true;
	});
}

function getString(value: unknown): string | null {
	return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function asIsoString(value: unknown): string | null {
	const date = asDate(value);
	return date ? date.toISOString() : null;
}

function asDate(value: unknown): Date | null {
	if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
	if (typeof value === 'string' && value.trim()) {
		const parsed = new Date(value);
		return Number.isNaN(parsed.getTime()) ? null : parsed;
	}
	return null;
}

function asStringArray(value: unknown): string[] {
	if (Array.isArray(value))
		return value.filter((entry): entry is string => typeof entry === 'string');
	if (typeof value === 'string')
		return value
			.split(',')
			.map((entry) => entry.trim())
			.filter(Boolean);
	return [];
}

/** Reads the city, state and zip from the end of an address, where US addresses put them. */
function parseLocation(location: string | null): {
	city: string | null;
	state: string | null;
	zip: string | null;
} {
	const address = (location ?? '')
		.replace(/\n+/g, ', ')
		.replace(/\s+/g, ' ')
		.replace(/,\s*(?:USA?|U\.S\.(?:A\.)?|United States(?: of America)?)\s*$/i, '')
		.trim();
	const zip = address.match(/(?:^|\s)(\d{5}(?:-\d{4})?)$/)?.[1] ?? null;
	const beforeZip = (zip ? address.slice(0, -zip.length) : address).replace(/[,\s]+$/, '');
	const lastPart = beforeZip.split(',').at(-1)?.trim();
	const code = beforeZip.match(/\b[A-Z]{2}$/)?.[0];
	const stateText = stateCode(lastPart) ? lastPart : code;
	const state =
		stateCode(stateText) ?? (stateText === 'PR' || stateText === 'GU' ? stateText : null);
	if (!state || !stateText) return { city: null, state: null, zip };

	const beforeState = beforeZip.slice(0, -stateText.length);
	const city = beforeState
		.split(',')
		.map((part) => part.trim())
		.filter(Boolean)
		.at(-1);
	// Without a comma, or after a street number, the city cannot be told from the street.
	const known = city && beforeState.includes(',') && !/^\d/.test(city);
	return { city: known ? city : null, state, zip };
}

const ONLINE_LINK =
	/\bzoom\.us\b|\bteams\.(?:microsoft|live)\.com\b|\bmeet\.google\b|\bwebex\.com\b/;
const ONLINE_PLACE = /\b(?:virtual|virtually|online|zoom|webinar|microsoft teams|teams meeting)\b/;

function detectVirtualEvent(
	location: string | null,
	url: string | null,
	description: string | null
): boolean {
	// A stated place decides: "register online" or "youth teams" in the text says nothing about it.
	if (location) {
		const place = location.toLowerCase();
		return ONLINE_LINK.test(place) || ONLINE_PLACE.test(place);
	}
	const text = `${url ?? ''} ${description ?? ''}`.toLowerCase();
	return (
		ONLINE_LINK.test(text) ||
		/\b(?:virtual|online) (?:event|meeting|session|workshop|webinar|class|training|gathering|conference)\b/.test(
			text
		) ||
		/\b(?:via|on|over) zoom\b/.test(text)
	);
}
