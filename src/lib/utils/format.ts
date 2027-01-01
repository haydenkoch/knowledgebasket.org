import { SITE_TIME_ZONE, zonedParts } from './deadline';
const namedEntities: Record<string, string> = {
	nbsp: ' ',
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'"
};

/** Remove HTML tags AND decode common HTML entities for plain-text display (e.g. in list cards). */
export function decodeHtmlEntities(text: string): string {
	return text.replace(/&(\w+|#\d+|#x[\da-fA-F]+);/g, (entity: string, name: string) => {
		if (!name.startsWith('#'))
			return Object.hasOwn(namedEntities, name) ? namedEntities[name] : entity;
		const code = Number(name.slice(1).replace(/^x/, '0x'));
		return code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)
			? '\uFFFD'
			: String.fromCodePoint(code);
	});
}

export function stripHtml(html: string): string {
	if (!html) return '';
	return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * stripHtml for card excerpts. A removed tag leaves a space, so "Circle <b>1</b>, a" reads
 * "Circle 1 , a"; this closes the gap before punctuation. Display only: imports and stored text
 * keep using stripHtml unchanged.
 */
export function excerptText(html: string): string {
	return stripHtml(html).replace(/ ([,;:.!?])(?= |$)/g, '$1');
}

/** Match item against search query (title, description, and extra text fields). */
export function matchSearch<T extends { title: string; description?: string }>(
	item: T,
	q: string,
	extraFields: (keyof T)[] = []
): boolean {
	if (!q || !q.trim()) return true;
	const term = q.trim().toLowerCase();
	const hay = [
		item.title,
		item.description ?? '',
		...extraFields.map((k) => String((item as Record<string, unknown>)[k as string] ?? ''))
	]
		.join(' ')
		.toLowerCase();
	return hay.includes(term);
}

/** Filter items by facet selections: each key in facets is a field name, value is array of selected values; empty array = no filter. */
export function filterByFacets<T>(items: T[], facets: Record<string, string[]>): T[] {
	return items.filter((item) => {
		const obj = item as Record<string, unknown>;
		for (const [field, selected] of Object.entries(facets)) {
			if (selected.length === 0) continue;
			const val = obj[field];
			const str = val != null ? String(val) : '';
			if (!selected.includes(str)) return false;
		}
		return true;
	});
}

/** Get event type tags from event (types array or type string). Split only on " / " or "," so multi-word tags stay one (e.g. "Big Time", "Art Exhibit", "Trade Show"). */
export function getEventTypeTags(event: { type?: string; types?: string[] }): string[] {
	if (event.types?.length) return event.types;
	const t = (event.type ?? '').trim();
	if (!t) return [];
	// Split at slash or comma only — never at space
	return t
		.split(/\s*\/\s*|,\s*/)
		.map((s) => s.trim())
		.filter(Boolean);
}

/** A listing's main choice followed by its other ones, each once. */
export const mainFirst = (main?: string | null, others?: string[] | null): string[] => [
	...new Set([main, ...(others ?? [])].filter((value): value is string => Boolean(value)))
];

/** Event matches a type group if it has any tag in the group's tags. */
export function eventMatchesTypeGroup(
	event: { type?: string; types?: string[] },
	groupTags: readonly string[]
): boolean {
	const tags = getEventTypeTags(event);
	return tags.some((tag) => groupTags.includes(tag));
}

/** Count items per value for given field (for sidebar facet counts). */
export function facetCounts<T>(items: T[], field: keyof T): Record<string, number> {
	const out: Record<string, number> = {};
	for (const item of items) {
		const val = (item as Record<string, unknown>)[field as string];
		const str = val != null ? String(val) : '';
		if (!str) continue;
		out[str] = (out[str] ?? 0) + 1;
	}
	return out;
}

/**
 * Parse event start date (MM/DD/YYYY or ISO). Returns timestamp for sorting or null.
 * An instant is read on the site's Pacific clock and returned with those fields as local
 * time, so the server and every browser show the hour the calendar shows.
 */
export function parseEventStart(startDate?: string): number | null {
	if (!startDate?.trim()) return null;
	const s = startDate.trim();
	const mdy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
	if (mdy) {
		const d = new Date(Number(mdy[3]), Number(mdy[1]) - 1, Number(mdy[2]));
		return isNaN(d.getTime()) ? null : d.getTime();
	}
	// A date without a clock belongs to the same calendar day in every browser.
	const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s);
	if (isNaN(d.getTime())) return null;
	if (!hasZone(s)) return d.getTime();
	const p = zonedParts(d, SITE_TIME_ZONE);
	return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second).getTime();
}

const hasZone = (value: string) => /T.*(Z|[+-]\d{2}:?\d{2})$/i.test(value);

type Featurable = { featured?: boolean; featuredOrder?: number; startDate?: string };

/** The Featured list in the order staff chose, then other featured events, then the rest by date. */
export function byFeatured(a: Featurable, b: Featurable): number {
	const place = (event: Featurable) => event.featuredOrder ?? (event.featured ? 1e6 : 1e6 + 1);
	const start = (event: Featurable) => parseEventStart(event.startDate) ?? Number.MAX_SAFE_INTEGER;
	return place(a) - place(b) || start(a) - start(b);
}

/** Today's date on the site's Pacific clock, as local fields like parseEventStart. */
export function siteNow(): Date {
	return new Date(parseEventStart(new Date().toISOString())!);
}

/** This weekend, from today if it has already begun, to the end of Sunday. */
export function weekendRange(now: Date): { start: number; end: number } {
	const [year, month, day] = [now.getFullYear(), now.getMonth(), now.getDate()];
	const toSunday = (7 - now.getDay()) % 7;
	return {
		start: new Date(year, month, day + Math.max(0, toSunday - 1)).getTime(),
		end: new Date(year, month, day + toSunday, 23, 59, 59, 999).getTime()
	};
}

function isSameCalendarDay(start: Date, end: Date): boolean {
	return (
		start.getFullYear() === end.getFullYear() &&
		start.getMonth() === end.getMonth() &&
		start.getDate() === end.getDate()
	);
}

function hasExplicitTime(date: Date): boolean {
	return !(
		date.getHours() === 0 &&
		date.getMinutes() === 0 &&
		date.getSeconds() === 0 &&
		date.getMilliseconds() === 0
	);
}

function formatClock(date: Date): string {
	return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
}

/** Format event date for list/card: "Jun 8" or "Jun 8 – 12", if asked with a year that is not this one. */
export function formatEventDateShort(
	startDate?: string,
	endDate?: string,
	withYear = false
): string {
	const start = startDate?.trim() ? new Date(parseEventStart(startDate)!) : null;
	if (!start || isNaN(start.getTime())) return 'Date TBA';
	const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
	const startStr = start.toLocaleDateString('en-US', opts);
	const year = (date: Date) =>
		withYear && date.getFullYear() !== new Date().getFullYear() ? `, ${date.getFullYear()}` : '';
	if (!endDate?.trim()) return startStr + year(start);
	const end = new Date(parseEventStart(endDate)!);
	if (isNaN(end.getTime()) || isSameCalendarDay(start, end)) return startStr + year(start);
	const sameYear = start.getFullYear() === end.getFullYear();
	if (withYear && !sameYear)
		return `${startStr}, ${start.getFullYear()} – ${end.toLocaleDateString('en-US', opts)}, ${end.getFullYear()}`;
	return sameYear && start.getMonth() === end.getMonth()
		? `${startStr} – ${end.getDate()}${year(end)}`
		: `${startStr} – ${end.toLocaleDateString('en-US', opts)}${year(end)}`;
}

/** Format for detail page: "Saturday, June 8, 2025" or "Jun 8 – Jun 12, 2025". */
export function formatEventDateRange(startDate?: string, endDate?: string): string {
	const start = startDate?.trim() ? parseEventStart(startDate) : null;
	if (start == null) return 'Date TBA';
	const startD = new Date(start);
	const longOpts: Intl.DateTimeFormatOptions = {
		weekday: 'long',
		month: 'long',
		day: 'numeric',
		year: 'numeric'
	};
	if (!endDate?.trim()) return startD.toLocaleDateString('en-US', longOpts);
	const end = parseEventStart(endDate);
	if (end == null) return startD.toLocaleDateString('en-US', longOpts);
	const endD = new Date(end);
	if (isSameCalendarDay(startD, endD)) return startD.toLocaleDateString('en-US', longOpts);
	const shortOpts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' };
	return `${startD.toLocaleDateString('en-US', shortOpts)} – ${endD.toLocaleDateString('en-US', shortOpts)}`;
}

/** Return { year, month (0–11), day } for event start, or null. */
export function eventCalendarParts(
	startDate?: string
): { year: number; month: number; day: number } | null {
	const t = parseEventStart(startDate);
	if (t == null) return null;
	const d = new Date(t);
	return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() };
}

/** Return YYYY-MM-DD for event start (for calendar URL params), or null. */
export function eventDateForCalendarUrl(startDate?: string): string | null {
	const p = eventCalendarParts(startDate);
	if (!p) return null;
	const m = String(p.month + 1).padStart(2, '0');
	const d = String(p.day).padStart(2, '0');
	return `${p.year}-${m}-${d}`;
}

/** Format time for event start (e.g. "2:00 PM") when date has time component; otherwise null. */
export function formatEventTime(startDate?: string): string | null {
	const t = parseEventStart(startDate);
	if (t == null) return null;
	const d = new Date(t);
	if (!hasExplicitTime(d)) return null;
	return formatClock(d);
}

/** Format a same-day time window (e.g. "10:00 AM – 3:00 PM") or a single start time. */
export function formatEventTimeRange(startDate?: string, endDate?: string): string | null {
	const startTs = parseEventStart(startDate);
	if (startTs == null) return null;
	const start = new Date(startTs);
	if (!hasExplicitTime(start)) return null;

	const endTs = endDate?.trim() ? parseEventStart(endDate) : null;
	if (endTs == null || endTs <= startTs) return formatClock(start);

	const end = new Date(endTs);
	if (!isSameCalendarDay(start, end) || !hasExplicitTime(end)) return formatClock(start);

	const startLabel = formatClock(start);
	const endLabel = formatClock(end);
	return startLabel === endLabel ? startLabel : `${startLabel} – ${endLabel}`;
}

/** Format for a Google Calendar URL: YYYYMMDDTHHmmssZ (UTC), or YYYYMMDD for a day with no clock. */
function toGoogleDate(value: string, extraDays = 0): string | null {
	const s = value.trim();
	if (hasZone(s) && !isNaN(Date.parse(s)))
		return new Date(s)
			.toISOString()
			.replace(/[-:]/g, '')
			.replace(/\.\d{3}/, '');
	const ts = parseEventStart(s);
	if (ts == null) return null;
	const d = new Date(ts);
	d.setDate(d.getDate() + extraDays);
	const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
	if (!hasExplicitTime(d)) return day;
	const clock = [d.getHours(), d.getMinutes(), d.getSeconds()]
		.map((n) => String(n).padStart(2, '0'))
		.join('');
	return `${day}T${clock}`;
}

/** Build Google Calendar "Add to calendar" URL for an event, or null if no start date. */
export function eventGoogleCalendarUrl(event: {
	title?: string;
	startDate?: string;
	endDate?: string;
	description?: string;
	location?: string;
}): string | null {
	const start = parseEventStart(event.startDate);
	if (start == null || !event.startDate) return null;
	const end = event.endDate?.trim() ? parseEventStart(event.endDate) : null;
	const last = end != null && end > start && event.endDate ? event.endDate : event.startDate;
	const from = toGoogleDate(event.startDate);
	// Google reads a day with no clock as all-day, ending the morning after the last day.
	const to = toGoogleDate(last, from?.includes('T') ? 0 : 1);
	if (!from || !to) return null;
	const params = new URLSearchParams({
		action: 'TEMPLATE',
		text: (event.title ?? 'Event').slice(0, 200),
		dates: `${from}/${to}`,
		details: stripHtml(String(event.description ?? '')).slice(0, 500),
		location: (event.location ?? '').slice(0, 200)
	});
	return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** An amount or a range in words, such as $52,000 to $68,000. */
export function money(min?: number | null, max?: number | null) {
	const usd = (amount: number) =>
		amount.toLocaleString('en-US', {
			style: 'currency',
			currency: 'USD',
			trailingZeroDisplay: 'stripIfInteger'
		});
	// Sources send 0 for "not given".
	min ||= null;
	max ||= null;
	if (min != null && max != null && min !== max) return `${usd(min)} to ${usd(max)}`;
	if (min != null) return max == null ? `From ${usd(min)}` : usd(min);
	return max != null ? `Up to ${usd(max)}` : undefined;
}

const PAY_UNITS: Record<string, string> = {
	hourly: 'an hour',
	hour: 'an hour',
	daily: 'a day',
	day: 'a day',
	weekly: 'a week',
	week: 'a week',
	monthly: 'a month',
	month: 'a month',
	annual: 'a year',
	annually: 'a year',
	yearly: 'a year',
	year: 'a year',
	salary: 'a year'
};

/** A job's pay as visitors read it: the words given, or else the amounts with what they are paid as. */
export function jobPay(job: {
	compensationDescription?: string | null;
	compensationMin?: number | null;
	compensationMax?: number | null;
	compensationType?: string | null;
}): string | null {
	const words = job.compensationDescription?.trim();
	if (words) return words;
	const amount = money(job.compensationMin, job.compensationMax);
	if (!amount) return null;
	const type = job.compensationType?.trim();
	if (!type) return amount;
	const unit = PAY_UNITS[type.toLowerCase()];
	return unit ? `${amount} ${unit}` : `${amount} (${type})`;
}
