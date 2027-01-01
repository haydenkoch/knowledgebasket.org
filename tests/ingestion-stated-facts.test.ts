import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
	compositeKey,
	contentFingerprint,
	legacySourceChangeHash,
	runDedupeStrategies,
	sourceChangeHash
} from '../src/lib/server/ingestion/dedupe';
import { computeQualityFlags } from '../src/lib/server/ingestion/evidence';
import { adapterRegistry } from '../src/lib/server/ingestion/registry';
import { statedJobType, statesRolling } from '../src/lib/server/ingestion/shared';
import { planCandidateMerge } from '../src/lib/server/import-candidate-merge';
import type {
	DedupeLookup,
	NormalizedFunding,
	NormalizedJob,
	SourceRecord
} from '../src/lib/server/ingestion/types';

const fixture = (name: string) => readFileSync(`tests/fixtures/ingestion/${name}`, 'utf8');
const seeds = JSON.parse(
	readFileSync('source-ops/data/coil-sources.json', 'utf8')
) as SourceRecord[];

async function read<T>(slug: string, raw: string) {
	const source = seeds.find((entry) => entry.slug === slug)!;
	const adapter = adapterRegistry.get(source.adapterType!)!;
	const parsed = await adapter.parse(raw, source.adapterConfig as never);
	const { records } = await adapter.normalize(
		parsed.items,
		source.coils[0]!,
		source.adapterConfig as never
	);
	return records as T[];
}

const flags = (record: NormalizedFunding) =>
	computeQualityFlags(record, {}, [], {}).map((flag) => flag.code);

describe('job type', () => {
	it.each([
		['jobs-nafoa-job-board', 'nafoa.xml', 'full_time'],
		['jobs-tribal-college-journal', 'tribal-college-journal.html', 'full_time'],
		['jobs-native-americans-in-philanthropy', 'native-americans-in-philanthropy.html', 'full_time'],
		['jobs-nativehire-tribal-employment-database', 'nativehire.xml', null],
		['jobs-nnahra-open-positions', 'nnahra.html', null],
		['jobs-toiyabe-indian-health-project', 'toiyabe.xml', null],
		// "Part- Time" is only in the title.
		['jobs-chapa-de-indian-health', 'chapa-de.xml', null]
	])('%s', async (slug, file, type) => {
		const jobs = await read<NormalizedJob>(slug, fixture(file));
		expect(jobs.length).toBeGreaterThan(0);
		for (const job of jobs) expect(job.job_type).toBe(type);
	});

	it.each([
		['Part-time', [], 'part_time'],
		['Temporary, Full-time', [], 'temporary'],
		['Internship', [], 'internship'],
		['Full or Part Time', [], null],
		['Intermittent', [], null],
		['', ['Careers', 'Contract'], 'contract'],
		['', ['Contract Management', 'Internal Audit'], null]
	])('label %j and categories %j give %s', (label, categories, type) => {
		expect(statedJobType(label, categories)).toBe(type);
	});

	it('leaves a job type a person set', () => {
		const plan = planCandidateMerge(
			'jobs',
			{ title: 'Cook', job_type: null },
			{ title: 'Cook', job_type: 'part_time' },
			{ title: 'Cook', job_type: 'full_time' }
		);
		expect(plan.patch).not.toHaveProperty('jobType');
	});
});

describe('rolling deadlines', () => {
	const csv = (deadline: string, purpose = 'Ongoing support for Tribes.') =>
		'PortalID,Status,ApplicantType,Title,AgencyDept,GrantURL,Purpose,ApplicationDeadline\n' +
		`1,active,Tribal Government,Water,DWR,https://example.org/a,${purpose},${deadline}\n`;
	const grant = async (raw: string) =>
		(await read<NormalizedFunding>('funding-california-grants-portal-tribal-eligible', raw))[0]!;

	it('is false, and the reviewer is told, when the source gives no deadline', async () => {
		const record = await grant(csv(''));
		expect(record.is_rolling).toBe(false);
		expect(flags(record)).toContain('missing_deadline');
	});

	it('is true, with no warning, when the source says so', async () => {
		for (const raw of [csv('Ongoing'), csv('', 'Proposals are accepted on a rolling basis.')]) {
			const record = await grant(raw);
			expect(record.is_rolling).toBe(true);
			expect(flags(record)).not.toContain('missing_deadline');
		}
	});

	it('reads words in a deadline column that is parsed as a date', async () => {
		const raw = fixture('climate-guide.html').replace('1/19/2027', 'Rolling');
		const [first] = await read<NormalizedFunding>('funding-tribal-climate-funding-guide', raw);
		expect(first).toMatchObject({ deadline: null, is_rolling: true });
	});

	it('is false for a Grants.gov hit with a blank close date', async () => {
		const grants = await read<NormalizedFunding>(
			'funding-grants-gov-indian-health-service',
			fixture('grants-gov.json')
		);
		const blank = grants.filter((entry) => !entry.deadline);
		expect(blank.length).toBeGreaterThan(0);
		for (const entry of blank) expect(flags(entry)).toContain('missing_deadline');
	});

	it('does not take a loose word in prose as a statement', () => {
		expect(statesRolling([], ['Continuous improvement of ongoing programs'])).toBe(false);
		expect(statesRolling(['Open until filled'])).toBe(true);
	});
});

describe('listings imported before unknown values were left unknown', () => {
	const unstated = async () => {
		const [job] = await read<NormalizedJob>(
			'jobs-nativehire-tribal-employment-database',
			fixture('nativehire.xml')
		);
		return job!;
	};
	const lookup = (contentHash: string) =>
		({
			bySourceLink: async () => ({
				linkId: 'l',
				contentHash,
				canonicalRecordId: 'c',
				canonicalTitle: 't',
				publishedRecordId: 'p'
			})
		}) as unknown as DedupeLookup;
	const result = async (stored: string, record: NormalizedJob) =>
		(
			await runDedupeStrategies([], record, 's', lookup(stored), {
				externalId: '1',
				sourceContentHash: sourceChangeHash(record),
				legacyContentHashes: [legacySourceChangeHash(record)]
			})
		).result;

	it('are still the same listing', async () => {
		const job = await unstated();
		const before: NormalizedJob = { ...job, job_type: 'full_time' };
		expect(await result(sourceChangeHash(before), job)).toBe('duplicate');
		expect(await result(sourceChangeHash(job), job)).toBe('duplicate');
		expect(contentFingerprint(job)).toBe(contentFingerprint(before));
	});

	it('are an update when the source then states a type', async () => {
		const job = await unstated();
		const stated: NormalizedJob = { ...job, job_type: 'full_time' };
		expect(await result(sourceChangeHash(job), stated)).toBe('update');
	});

	it('keep their grant keys', async () => {
		const [record] = await read<NormalizedFunding>(
			'funding-california-grants-portal-tribal-eligible',
			fixture('california-grants.csv')
		);
		const before = { ...record!, is_rolling: true };
		expect(record!.is_rolling).toBe(false);
		expect(compositeKey(record!)).toEqual(compositeKey(before));
		expect(legacySourceChangeHash(record!)).toBe(sourceChangeHash(before));
	});
});
