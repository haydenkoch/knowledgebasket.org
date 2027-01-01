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

const PAY_WORDING_ONLY =
	/\b(?:up\s+to|max(?:imum)?|no\s+more\s+than|under|less\s+than|bonus(?:es)?|stipends?|incentives?|allowances?|relocation|differentials?)\b/i;

const PAY_AMOUNT =
	/(?:\$\s*)?\b\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:[kmb]|mm|thousand|million|billion)\b)?/gi;

function statedPayAmount(value: unknown): number | null {
	const amount = parseNumberLike(value);
	if (amount === null || !Number.isFinite(amount) || amount <= 0) return null;
	if (typeof value === 'string') {
		const [first, extra] = value.matchAll(PAY_AMOUNT);
		if (extra || parseNumberLike(first?.[0]) !== amount) return null;
	}
	return amount;
}

export function jobPay(fields: Record<string, unknown>, type: string | null) {
	const pay = readText(fields.pay);
	const text = pay ?? type ?? '';
	const amounts = [...text.matchAll(PAY_AMOUNT)];
	const first = amounts[0];
	const second = amounts[1];
	const last = amounts.at(-1);
	const hasTextPay =
		amounts.some(([amount]) => amount.startsWith('$')) ||
		(first?.index === 0 &&
			last &&
			(pay !== null ||
				/^\s*(?:$|\/|(?:hourly|monthly|annual(?:ly)?|weekly|daily|yearly|bi|semi|per)\b)/i.test(
					text.slice(last.index + last[0].length)
				)));
	// A separate bonus or a choice between rates does not supply a range endpoint.
	const joined =
		!second ||
		(amounts.length === 2 &&
			/^\s*(?:(?:(?:\/\s*|per\s+)(?:hr|hour|mo|month|yr|year)|hourly|monthly|annual(?:ly)?)\b\s*)?(?:[-–—]|to\b)\s*$/i.test(
				text.slice(first.index + first[0].length, second.index)
			));
	const min = statedPayAmount(fields.pay_min) ?? statedPayAmount(hasTextPay ? first?.[0] : null);
	const max =
		statedPayAmount(fields.pay_max) ?? statedPayAmount(hasTextPay && joined ? second?.[0] : null);
	const explicitPeriod = readText(fields.pay_period)?.toLowerCase();
	const unit = { hour: 'hourly', month: 'monthly', year: 'annual', week: 'weekly', day: 'daily' };
	const periodText =
		explicitPeriod && Object.hasOwn(unit, explicitPeriod)
			? unit[explicitPeriod as keyof typeof unit]
			: explicitPeriod;
	const period = salaryPeriod([periodText, text].filter(Boolean).join(' '));
	const statedAmounts = [fields.pay_min, fields.pay_max].filter((value) => parseNumberLike(value));
	const hasPay =
		statedAmounts.length > 0 || (hasTextPay && amounts.some(([amount]) => parseNumberLike(amount)));
	const clearPayText =
		joined &&
		!PAY_WORDING_ONLY.test(text) &&
		!/[-−]$/.test(text.slice(0, first?.index ?? 0)) &&
		amounts.every((amount) => !/^\w/.test(text.slice(amount.index + amount[0].length)));
	const structured =
		(!hasTextPay || clearPayText) &&
		period !== null &&
		(min !== null || max !== null) &&
		(min === null || max === null || min <= max);
	const wording = hasTextPay ? text : statedAmounts.join(' - ');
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
		/\b(?:weekly|(?:bi|semi)[\s\u2010-\u2014-]*(?:weekly|monthly|annual(?:ly)?)|twice[ -](?:(?:a|per)[ -])?month(?:ly)?|daily|fortnightly|every[ -](?:two|2)[ -]weeks|every other week|per[ -](?:week|day))\b|\/\s*(?:week|wk|day)\b/i.test(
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
