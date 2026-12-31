import { normalizeUrl } from '../dedupe';
import {
	cleanText,
	jobLocation,
	parseDateLike,
	parseNumberLike,
	remoteWithoutPlace,
	splitTags,
	statedJobType
} from '../shared';
import type { AdapterConfig, NormalizedJob } from '../types';

const NAMED_JOB_FIELDS = [
	'organization',
	'type',
	'department',
	'pay',
	'pay_min',
	'pay_max',
	'pay_period'
];

export function normalizeListedJob(
	fields: Record<string, unknown>,
	config: AdapterConfig
): NormalizedJob {
	const extended =
		config.fixedValues !== undefined ||
		config.fieldMap !== undefined ||
		NAMED_JOB_FIELDS.some((field) => Object.hasOwn(fields, field));
	const tags = splitTags(fields.category);
	const type = readText(fields.job_type) ?? readText(fields.type);
	const place = readText(fields.location);
	const statedPlace = extended
		? place?.replace(/\s*\((?:hybrid|remote)\)\s*$/i, '')
		: fields.location;
	const location = jobLocation(statedPlace, config.defaultState);
	const workMode = [readText(fields.location), type].filter(Boolean).join(' ');
	const hybrid = extended && /\bhybrid\b/i.test(workMode);
	const remote = extended ? !hybrid && /\bremote\b/i.test(workMode) : location.is_remote;
	if (extended && remote && remoteWithoutPlace(location.location_city)) {
		location.location_state = jobLocation(statedPlace).location_state;
	}
	const url = normalizeUrl(readText(fields.url));
	return {
		coil: 'jobs',
		title: readText(fields.title) ?? 'Untitled job',
		description: cleanText(readText(fields.description)),
		url,
		organization_name:
			cleanText(readText(fields.employer)) ??
			cleanText(readText(fields.organization)) ??
			readText(config.defaultEmployer),
		organization_id: null,
		tags,
		region: null,
		image_url: null,
		job_type: statedJobType(type, tags),
		...jobPay(fields, extended ? type : null),
		...location,
		is_remote: remote,
		is_hybrid: hybrid,
		closing_date: parseDateLike(fields.deadline),
		posted_date: parseDateLike(fields.date),
		indian_preference: false,
		department: readText(fields.department),
		application_url: url,
		contact_email: null
	};
}

function jobPay(fields: Record<string, unknown>, type: string | null) {
	const text = readText(fields.pay) ?? type ?? '';
	const money = text.match(/\$\s*\d+(?:,\d{3})*(?:\.\d+)?/g);
	const plain = text.match(
		/^\s*(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s*(?:[-–—]|to)\s*(\d+(?:,\d{3})*(?:\.\d+)?))?(?=\s*(?:$|\/|hourly\b|monthly\b|annual(?:ly)?\b|weekly\b|daily\b|per\b|yearly\b))/i
	);
	const amounts = plain?.slice(1) ?? money ?? [];
	const min = (parseNumberLike(fields.pay_min) ?? parseNumberLike(amounts[0])) || null;
	const max = (parseNumberLike(fields.pay_max) ?? parseNumberLike(amounts[1])) || null;
	const explicitPeriod = readText(fields.pay_period)?.toLowerCase();
	const unit = { hour: 'hourly', month: 'monthly', year: 'annual', week: 'weekly', day: 'daily' };
	const periodText =
		explicitPeriod && Object.hasOwn(unit, explicitPeriod)
			? unit[explicitPeriod as keyof typeof unit]
			: explicitPeriod;
	const period = salaryPeriod([periodText, text].filter(Boolean).join(' '));
	const hasPay = min !== null || max !== null;
	const structured = hasPay && period !== null && (min === null || max === null || min <= max);
	const statedAmounts = [fields.pay_min, fields.pay_max].filter((value) => parseNumberLike(value));
	const wording = amounts.length ? text : statedAmounts.join(' - ');
	const periodWording =
		explicitPeriod && !wording.toLowerCase().includes(explicitPeriod)
			? readText(fields.pay_period)
			: null;
	return {
		salary_min: structured ? min : null,
		salary_max: structured ? max : null,
		salary_period: structured ? period : null,
		salary_description: hasPay ? [wording, periodWording].filter(Boolean).join(' ') : null
	};
}

function salaryPeriod(text: string): NormalizedJob['salary_period'] {
	if (
		/\b(?:weekly|bi[ -]?weekly|semi[ -]?monthly|twice[ -](?:(?:a|per)[ -])?month(?:ly)?|daily|fortnightly|every[ -](?:two|2)[ -]weeks|every other week|per[ -](?:week|day))\b|\/\s*(?:week|wk|day)\b/i.test(
			text
		)
	)
		return null;
	const stated = [
		['hourly', /\b(?:hourly|per hour)\b|\/\s*(?:hr|hour)\b/i],
		['monthly', /\b(?:monthly|per month)\b|\/\s*(?:mo|month)\b/i],
		['annual', /\b(?:annual(?:ly)?|yearly|per year|per annum)\b|\/\s*(?:yr|year)\b/i]
	] as const;
	const matches = stated.filter(([, pattern]) => pattern.test(text));
	return matches.length === 1 ? matches[0][0] : null;
}

function readText(value: unknown): string | null {
	return typeof value === 'string' && value.trim() ? value.trim() : null;
}
