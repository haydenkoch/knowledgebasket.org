import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { htmlSelectorAdapter } from '../src/lib/server/ingestion/adapters/html-selector';

const source = (
	JSON.parse(readFileSync('source-ops/data/coil-sources.json', 'utf8')) as {
		slug: string;
		adapterConfig: Record<string, unknown>;
	}[]
).find((entry) => entry.slug === 'jobs-round-valley-indian-tribes')!;

const listing = (category: string) => `
	<div class="w-dyn-item">
		<h1 class="team-name">Security Officer</h1>
		<a href="/job-categories/${category}/3451">View</a>
	</div>`;

describe('Round Valley job identity', () => {
	it('gives one job the same id under either category, and keeps the link the site gave', async () => {
		const parsed = await htmlSelectorAdapter.parse(
			listing('round-valley-indian-tribes-jobs') + listing('hidden-oaks-casino-jobs'),
			source.adapterConfig
		);

		// The first form is what imports have stored until now.
		const stored = 'https://www.rvit.org/job-categories/round-valley-indian-tribes-jobs/3451';
		expect(parsed.items.map((item) => item.sourceItemId)).toEqual([stored, stored]);
		expect(parsed.items.map((item) => item.sourceItemUrl)).toEqual([
			stored,
			'https://www.rvit.org/job-categories/hidden-oaks-casino-jobs/3451'
		]);
	});
});
