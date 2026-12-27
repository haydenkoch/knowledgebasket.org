/**
 * Search-quality harness. Loads the corpus in tests/fixtures/search-corpus.ts,
 * runs every case through public global search and scores the ranking.
 * Set SEARCH_REPORT_FILE=/path/report.json to save the summary as JSON.
 */
import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { like } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { events, funding, jobs, redPagesBusinesses, toolboxResources } from '$lib/server/db/schema';
import { runUnifiedSearch } from '$lib/server/search-service';
import {
	HIDDEN_SLUGS,
	SEARCH_CASES,
	corpusBusinesses,
	corpusEvents,
	corpusFunding,
	corpusJobs,
	corpusResources,
	type SearchCase
} from './fixtures/search-corpus';

// 2026-12-20: 77/82 passed, MRR 0.951, median 13 ms (before the ranking work: 40/82, 0.701, 8 ms)
export const MIN_PASS_RATE = 0.92;
export const MIN_MRR = 0.93;
/** Generous: the median is about 13 ms on a local database. */
export const MAX_MEDIAN_MS = 250;

const RUNS = 3;
const tables = [events, funding, jobs, redPagesBusinesses, toolboxResources];

async function clearCorpus() {
	for (const table of tables) await db.delete(table).where(like(table.slug, 'sr-%'));
}

async function search(c: SearchCase) {
	const response = await runUnifiedSearch({
		surface: 'global',
		scope: c.scope,
		q: c.q,
		page: 1,
		limit: 24,
		sort: 'relevance',
		filters: {}
	});
	return response.results.map((r) => r.slug ?? '');
}

type Scored = {
	id: string;
	kind: string;
	pass: boolean;
	rr: number;
	ms: number;
	leaked: string[];
	expected: string;
	got: string[];
};

async function score(c: SearchCase): Promise<Scored> {
	const times: number[] = [];
	let all: string[] = [];
	for (let run = 0; run < RUNS; run++) {
		const start = performance.now();
		all = await search(c);
		times.push(performance.now() - start);
	}
	const kept = all.filter((s) => s.startsWith('sr-'));
	const within = c.within ?? 5;
	const leaked = (c.absent ?? []).filter((s) => all.includes(s));
	const rank = c.first ? kept.indexOf(c.first) + 1 : 0;
	const pass =
		(!c.first || rank === 1) &&
		(c.top ?? []).every((s) => kept.slice(0, within).includes(s)) &&
		leaked.length === 0;
	const expected = [
		c.first && `first ${c.first}`,
		c.top?.length && `top${within} ${c.top.join(' ')}`,
		c.absent?.length && `absent ${c.absent.length}`
	]
		.filter(Boolean)
		.join('; ');
	return {
		id: c.id,
		kind: c.kind,
		pass,
		rr: rank > 0 ? 1 / rank : 0,
		ms: median(times),
		leaked,
		expected,
		got: kept.slice(0, 5)
	};
}

function median(values: number[]) {
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentile(values: number[], p: number) {
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

const round = (n: number, places = 3) => Number(n.toFixed(places));

function summarize(scored: Scored[]) {
	const kinds: Record<string, { passed: number; total: number }> = {};
	for (const s of scored) {
		const k = (kinds[s.kind] ??= { passed: 0, total: 0 });
		k.total++;
		if (s.pass) k.passed++;
	}
	const ranked = scored.filter((s) => SEARCH_CASES.find((c) => c.id === s.id)?.first);
	const latencies = scored.map((s) => s.ms);
	return {
		date: new Date().toISOString(),
		passed: scored.filter((s) => s.pass).length,
		total: scored.length,
		passRate: round(scored.filter((s) => s.pass).length / scored.length),
		mrr: round(ranked.reduce((sum, s) => sum + s.rr, 0) / Math.max(1, ranked.length)),
		medianMs: round(median(latencies), 1),
		p95Ms: round(percentile(latencies, 95), 1),
		kinds,
		// Hidden rows (draft, expired, unlisted...) are a visibility bug, not a ranking miss.
		leaks: scored
			.map((s) => ({ id: s.id, leaked: s.leaked.filter((slug) => HIDDEN_SLUGS.includes(slug)) }))
			.filter((s) => s.leaked.length),
		failing: scored
			.filter((s) => !s.pass)
			.map((s) => ({ id: s.id, kind: s.kind, expected: s.expected, got: s.got }))
	};
}

describe.runIf(Boolean(process.env.DATABASE_URL))('search ranking quality', () => {
	beforeAll(async () => {
		await clearCorpus();
		await db.insert(events).values(corpusEvents);
		await db.insert(funding).values(corpusFunding);
		await db.insert(jobs).values(corpusJobs);
		await db.insert(redPagesBusinesses).values(corpusBusinesses);
		await db.insert(toolboxResources).values(corpusResources);
	});
	afterAll(clearCorpus);

	it('ranks the corpus well enough and never shows hidden rows', async () => {
		await search(SEARCH_CASES[0]); // warm-up
		const scored: Scored[] = [];
		for (const c of SEARCH_CASES) scored.push(await score(c));
		const summary = summarize(scored);

		console.log(
			`\nSearch ranking: ${summary.passed}/${summary.total} passed, MRR ${summary.mrr}, ` +
				`median ${summary.medianMs} ms, p95 ${summary.p95Ms} ms`
		);
		console.table(
			Object.entries(summary.kinds).map(([kind, k]) => ({ kind, passed: k.passed, total: k.total }))
		);
		console.table(summary.failing.map((f) => ({ ...f, got: f.got.join(' ') })));
		if (process.env.SEARCH_REPORT_FILE) {
			writeFileSync(process.env.SEARCH_REPORT_FILE, JSON.stringify(summary, null, 2));
		}

		expect(summary.leaks).toEqual([]);
		expect(summary.passRate).toBeGreaterThanOrEqual(MIN_PASS_RATE);
		expect(summary.mrr).toBeGreaterThanOrEqual(MIN_MRR);
		expect(summary.medianMs).toBeLessThanOrEqual(MAX_MEDIAN_MS);
	});
});
