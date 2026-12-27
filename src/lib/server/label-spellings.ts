import { sql, type SQLWrapper } from 'drizzle-orm';
import { jobTypeOptions } from '$lib/data/formSchema';
import type { CoilKey } from '$lib/data/kb';
import { funding, jobs } from './db/schema';

/** Every spelling migration 0004 joins, and the one it stores. Keep the two lists the same. */
const applicantTypes: Record<string, string> = {
	tribal_gov: 'tribal_gov',
	tribal_government: 'tribal_gov',
	tribal_governments: 'tribal_gov',
	tribal_enterprise: 'tribal_enterprise',
	nonprofit: 'nonprofit',
	nonprofits: 'nonprofit',
	for_profit: 'for_profit',
	businesses: 'for_profit',
	individual: 'individual',
	individuals: 'individual',
	community_org: 'community_org',
	community_organization: 'community_org',
	artists: 'Artists',
	students: 'Students'
};

const jobTypes = Object.fromEntries(
	jobTypeOptions.filter(({ value }) => value).map(({ value }) => [value, value])
);

const currentLabel = (labels: Record<string, string>, by: string) => (value: string) => {
	const written = value
		.trim()
		.replace(/[\s_-]+/g, by)
		.toLowerCase();
	return Object.hasOwn(labels, written) ? labels[written] : value;
};
/** The same in SQL. Words it does not know stay as they are stored. */
const currentLabelSql = (labels: Record<string, string>, by: string, value: SQLWrapper) =>
	sql`coalesce(${JSON.stringify(labels)}::jsonb ->> lower(regexp_replace(regexp_replace(${value}, '^\\s+|\\s+$', '', 'g'), '[\\s_-]+', ${by}, 'g')), ${value})`;

/** The filters whose labels were joined, and the spelling each label has now. */
export const renamedFilters: Partial<
	Record<CoilKey, { key: string; current: (value: string) => string }>
> = {
	jobs: { key: 'type', current: currentLabel(jobTypes, '-') },
	funding: { key: 'eligibilityType', current: currentLabel(applicantTypes, '_') }
};

/**
 * The filters read a listing's labels through these: the site before migration 0004 can still save
 * an old spelling until the new site replaces it.
 */
export const jobType = currentLabelSql(jobTypes, '-', jobs.jobType);
export const applicants = sql`array(select distinct ${currentLabelSql(applicantTypes, '_', sql`item`)} from unnest(${funding.eligibilityTypes}) item)`;
