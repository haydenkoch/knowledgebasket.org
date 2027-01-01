import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { expect, it } from 'vitest';

const databaseUrl = process.env.DATABASE_URL;
const migration = readFileSync(
	new URL('../drizzle/0004_join_duplicate_labels.sql', import.meta.url),
	'utf8'
).split('--> statement-breakpoint');

it.runIf(Boolean(databaseUrl))(
	'joins the spellings of one label and keeps other words',
	async () => {
		const sql = postgres(databaseUrl!, { max: 1, onnotice: () => {} });
		try {
			// Tables of this connection only, found before the real ones of the same name.
			await sql`create temp table jobs (id text, job_type text)`;
			await sql`create temp table funding (id text, eligibility_types text[])`;
			const jobs: Record<string, [string | null, string | null]> = {
				stored: ['full-time', 'full-time'],
				imported: ['full_time', 'full-time'],
				shown: ['Part-Time', 'part-time'],
				spaced: [' Full time\t', 'full-time'],
				capital: ['Contract', 'contract'],
				unknown: ['Seasonal_Crew', 'Seasonal_Crew'],
				none: [null, null]
			};
			const funding: Record<string, [(string | null)[] | null, (string | null)[] | null]> = {
				stored: [
					['tribal_gov', 'nonprofit'],
					['tribal_gov', 'nonprofit']
				],
				shown: [
					['Nonprofits\t', 'Tribal governments', 'Businesses'],
					['nonprofit', 'tribal_gov', 'for_profit']
				],
				both: [
					['Students', 'tribal_gov', 'Artists', 'Tribal government', 'tribal_government'],
					['Students', 'tribal_gov', 'Artists']
				],
				hyphen: [
					['for-profit', 'community_organization', 'Individuals'],
					['for_profit', 'community_org', 'individual']
				],
				unknown: [
					['Elders', 'Tribal governments and nonprofits'],
					['Elders', 'Tribal governments and nonprofits']
				],
				empty: [[], []],
				none: [null, null]
			};
			for (const [id, [before]] of Object.entries(jobs))
				await sql`insert into jobs values (${id}, ${before})`;
			for (const [id, [before]] of Object.entries(funding))
				await sql`insert into funding values (${id}, ${before})`;

			const after = async () => ({
				jobs: Object.fromEntries((await sql`select * from jobs`).map((r) => [r.id, r.job_type])),
				funding: Object.fromEntries(
					(await sql`select * from funding`).map((r) => [r.id, r.eligibility_types])
				)
			});
			const wanted = {
				jobs: Object.fromEntries(Object.entries(jobs).map(([id, [, end]]) => [id, end])),
				funding: Object.fromEntries(Object.entries(funding).map(([id, [, end]]) => [id, end]))
			};
			const run = () =>
				sql.begin(async (tx) => {
					let changed = 0;
					for (const statement of migration) changed += (await tx.unsafe(statement)).count ?? 0;
					return changed;
				});

			expect(await run()).toBe(7);
			expect(await after()).toEqual(wanted);
			// Nothing left to join.
			expect(await run()).toBe(0);
			expect(await after()).toEqual(wanted);
		} finally {
			await sql.end({ timeout: 5 });
		}
	}
);
