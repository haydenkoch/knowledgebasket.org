import type { EventItem, JobItem } from '$lib/data/kb';
import { SITE_TIME_ZONE, zonedParts } from '$lib/utils/deadline';
import type { JsonLdValue } from './metadata';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const pad = (value: number) => String(value).padStart(2, '0');

/** An ISO 8601 date-time with the site's Pacific offset (daylight saving aware). */
export function toSiteDateTime(value?: string | null): string | undefined {
	if (!value?.trim()) return undefined;
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return undefined;
	const p = zonedParts(date, SITE_TIME_ZONE);
	const wallClock = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
	const offset = Math.round((wallClock - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
	const sign = offset < 0 ? '-' : '+';
	const abs = Math.abs(offset);
	return (
		`${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}` +
		`${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
	);
}

function eventDate(value: string | undefined, allDay: boolean): string | undefined {
	const trimmed = value?.trim();
	if (!trimmed) return undefined;
	if (DATE_ONLY.test(trimmed)) return trimmed;
	if (allDay) return trimmed.endsWith('T00:00:00.000Z') ? trimmed.slice(0, 10) : undefined;
	return toSiteDateTime(trimmed);
}

export type EventJsonLdInput = {
	event: Pick<
		EventItem,
		| 'title'
		| 'startDate'
		| 'endDate'
		| 'isAllDay'
		| 'location'
		| 'address'
		| 'lat'
		| 'lng'
		| 'eventFormat'
		| 'virtualEventUrl'
		| 'registrationUrl'
		| 'eventUrl'
		| 'hostOrg'
		| 'organizationName'
		| 'soldOut'
		| 'status'
		| 'cancelledAt'
	>;
	url: string;
	description?: string | null;
	image?: string | null;
	price?: { min: number | null; isFree: boolean };
};

export function buildEventJsonLd({
	event,
	url,
	description,
	image,
	price
}: EventJsonLdInput): JsonLdValue {
	const allDay = Boolean(event.isAllDay) || DATE_ONLY.test(event.startDate?.trim() ?? '');
	const startDate = eventDate(event.startDate, allDay);
	const endDate = eventDate(event.endDate, allDay);
	const placeAddress = event.address || event.location;
	const place =
		placeAddress || event.lat != null
			? {
					'@type': 'Place',
					...(event.location && { name: event.location }),
					...(placeAddress && { address: placeAddress }),
					...(event.lat != null &&
						event.lng != null && {
							geo: { '@type': 'GeoCoordinates', latitude: event.lat, longitude: event.lng }
						})
				}
			: undefined;
	const virtual = {
		'@type': 'VirtualLocation',
		url: event.virtualEventUrl || event.eventUrl || url
	};
	const location =
		event.eventFormat === 'online'
			? virtual
			: event.eventFormat === 'hybrid'
				? [...(place ? [place] : []), virtual]
				: place;
	const attendanceMode =
		event.eventFormat === 'online'
			? 'https://schema.org/OnlineEventAttendanceMode'
			: event.eventFormat === 'hybrid'
				? 'https://schema.org/MixedEventAttendanceMode'
				: 'https://schema.org/OfflineEventAttendanceMode';
	const host = event.hostOrg || event.organizationName;
	const cancelled = event.status === 'cancelled' || Boolean(event.cancelledAt);
	const ticketUrl = event.registrationUrl || event.eventUrl;
	const knownPrice = price?.isFree ? 0 : (price?.min ?? null);
	const offers =
		ticketUrl || knownPrice != null
			? {
					'@type': 'Offer',
					url: ticketUrl || url,
					...(knownPrice != null && { price: knownPrice, priceCurrency: 'USD' }),
					availability: event.soldOut ? 'https://schema.org/SoldOut' : 'https://schema.org/InStock'
				}
			: undefined;

	return {
		'@context': 'https://schema.org',
		'@type': 'Event',
		name: event.title,
		...(description && { description }),
		...(startDate && { startDate }),
		...(endDate && { endDate }),
		eventStatus: cancelled
			? 'https://schema.org/EventCancelled'
			: 'https://schema.org/EventScheduled',
		eventAttendanceMode: attendanceMode,
		...(location && { location }),
		...(image && { image }),
		url,
		...(host && { organizer: { '@type': 'Organization', name: host } }),
		...(offers && { offers })
	};
}

const EMPLOYMENT_TYPES: Record<string, string> = {
	'full-time': 'FULL_TIME',
	'part-time': 'PART_TIME',
	contract: 'CONTRACTOR',
	contractor: 'CONTRACTOR',
	temporary: 'TEMPORARY',
	internship: 'INTERN',
	intern: 'INTERN',
	volunteer: 'VOLUNTEER',
	'per-diem': 'PER_DIEM'
};

const SALARY_UNITS: Record<string, string> = {
	hourly: 'HOUR',
	hour: 'HOUR',
	daily: 'DAY',
	day: 'DAY',
	weekly: 'WEEK',
	week: 'WEEK',
	monthly: 'MONTH',
	month: 'MONTH',
	annual: 'YEAR',
	annually: 'YEAR',
	yearly: 'YEAR',
	year: 'YEAR',
	salary: 'YEAR'
};

export type JobPostingJsonLdInput = {
	job: Pick<
		JobItem,
		| 'title'
		| 'employerName'
		| 'jobType'
		| 'workArrangement'
		| 'location'
		| 'city'
		| 'state'
		| 'compensationType'
		| 'compensationMin'
		| 'compensationMax'
		| 'publishedAt'
		| 'applicationDeadline'
		| 'applyUrl'
	>;
	url: string;
	description: string;
	logo?: string | null;
	image?: string | null;
};

export function buildJobPostingJsonLd({
	job,
	url,
	description,
	logo,
	image
}: JobPostingJsonLdInput): JsonLdValue {
	const remote = job.workArrangement === 'remote';
	const typeKey = job.jobType
		?.trim()
		.toLowerCase()
		.replace(/[\s_]+/g, '-');
	const employmentType = typeKey ? (EMPLOYMENT_TYPES[typeKey] ?? 'OTHER') : undefined;
	// The street address and ZIP stay with staff.
	const postal = {
		...(job.city && { addressLocality: job.city }),
		...(job.state && { addressRegion: job.state })
	};
	const address = Object.keys(postal).length
		? { '@type': 'PostalAddress', ...postal }
		: !remote && job.location
			? job.location
			: undefined;
	const unitText = SALARY_UNITS[job.compensationType?.trim().toLowerCase() ?? ''];
	const hasPay = job.compensationMin != null || job.compensationMax != null;

	return {
		'@context': 'https://schema.org',
		'@type': 'JobPosting',
		title: job.title,
		description,
		...(job.employerName && {
			hiringOrganization: {
				'@type': 'Organization',
				name: job.employerName,
				...(logo && { logo })
			}
		}),
		...(remote && { jobLocationType: 'TELECOMMUTE' }),
		...(address && { jobLocation: { '@type': 'Place', address } }),
		...(employmentType && { employmentType }),
		...(job.publishedAt && { datePosted: job.publishedAt }),
		...(job.applicationDeadline && { validThrough: job.applicationDeadline }),
		...(hasPay && {
			baseSalary: {
				'@type': 'MonetaryAmount',
				currency: 'USD',
				value: {
					'@type': 'QuantitativeValue',
					...(job.compensationMin != null && { minValue: job.compensationMin }),
					...(job.compensationMax != null && { maxValue: job.compensationMax }),
					...(unitText && { unitText })
				}
			}
		}),
		url,
		...(image && { image }),
		...(job.applyUrl && {
			applicationContact: { '@type': 'ContactPoint', url: job.applyUrl }
		})
	};
}
