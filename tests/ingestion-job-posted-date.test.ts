import { expect, it } from 'vitest';
import { htmlSelectorAdapter } from '../src/lib/server/ingestion/adapters/html-selector';
import type { NormalizedJob } from '../src/lib/server/ingestion/types';

// The page's date is when the job was posted. Used as the closing date too, it
// made a job posted last week arrive with its deadline already passed.
it('the day a job was posted is not also its closing date', async () => {
	const html = `<ul>
		<li class="job"><h3><a href="/jobs/1">Language Program Planner</a></h3>
		<span class="posted-on">December 1, 2026</span></li>
	</ul>`;
	const parsed = await htmlSelectorAdapter.parse(html, {
		itemSelector: 'li.job',
		baseUrl: 'https://jobs.example.org'
	});
	const { records } = await htmlSelectorAdapter.normalize(parsed.items, 'jobs', {});
	const [job] = records as NormalizedJob[];
	expect(job!.posted_date?.slice(0, 10)).toBe('2026-12-01');
	expect(job!.closing_date).toBeNull();
});

it('a job page that names a deadline keeps it', async () => {
	const { records } = await htmlSelectorAdapter.normalize(
		[
			{
				fields: { title: 'Planner', date: 'December 1, 2026', deadline: 'January 15, 2027' },
				sourceItemId: '1',
				sourceItemUrl: 'https://jobs.example.org/jobs/1'
			}
		],
		'jobs',
		{}
	);
	const [job] = records as NormalizedJob[];
	expect(job!.closing_date?.slice(0, 10)).toBe('2027-01-15');
	expect(job!.posted_date?.slice(0, 10)).toBe('2026-12-01');
});
