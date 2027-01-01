import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Seed and import data that writes public links. Checked by hand on 2026-12-20
// (see the seed link report); these tests stop known-bad addresses coming back.
const SEED_FILES = [
	'scripts/seed-coils.js',
	'scripts/seed-events.js',
	'scripts/toolbox-foundation-seed.js',
	'source-ops/data/coil-sources.json',
	...readdirSync(join(process.cwd(), 'scripts', 'data')).map((name) => `scripts/data/${name}`),
	'scripts/import-verified-native-events.mjs',
	'scripts/enrich-events-and-organizations.mjs',
	'scripts/curate-events-content.mjs',
	'scripts/standardize-event-venues.mjs',
	'scripts/host-verified-jobs-funding-logos.mjs',
	'scripts/reconcile-event-official-copy.mjs',
	'scripts/import-knowledge-basket-csv.mjs',
	'scripts/normalize-event-descriptions.mjs'
];

const BANNED: Array<[RegExp, string]> = [
	// The old US Indigenous Data Sovereignty Network domain is now a gambling site.
	[/usindigenousdata\.org/i, 'use https://usindigenousdatanetwork.org/'],
	// Signed Instagram and Facebook image links expire; those listings show no image.
	[/\.cdninstagram\.com\//i, 'signed Instagram image links expire'],
	[/\.fbcdn\.net\//i, 'signed Facebook image links expire'],
	// Dead, moved or wrong addresses replaced from the 2026-12-20 link check.
	[/fpcc\.ca\/resource\/language-revitalization-resources/i, 'moved to fpcc.ca/stories'],
	[/acf\.hhs\.gov\/ana\/resource\/native-business/i, 'dead'],
	[/cultural-survival-quarterly\/free-prior-and-informed-consent/i, 'dead'],
	[/www\.fs\.usda\.gov\/treesearch/i, 'moved to research.fs.usda.gov'],
	[/ncai\.org\/tribal-governance/i, 'dead'],
	[/nationalregister\/tribal-historic-preservation-programs/i, 'dead'],
	[/gender-news\/land-back/i, 'dead'],
	[/policy-analysis-research\/rebuilding-native-nations/i, 'dead'],
	[/tribal-self-governance\/getting-started/i, 'dead'],
	[/tribalselfgov\.org\/about\/sgcetc/i, 'dead'],
	[/idc1-024284\.pdf/i, 'dead'],
	[/fao\.org\/indigenous-peoples\/our-pillars/i, 'dead'],
	[/fseprd1019068/i, 'dead'],
	[/iccaforum\.org/i, 'domain now unrelated'],
	[/ncai\.org\/tribalnations\/introduction/i, 'dead'],
	[/nijc\.org\/pdfs/i, 'dead'],
	[/policy-issues\/tribal-governance\/consultation/i, 'generic page'],
	[/accountability-framework\.org/i, 'moved to afi.earth'],
	[/indigenous-world\.html/i, 'moved'],
	[/kcet\.org\/shows\/tending-nature/i, 'moved to pbssocal.org'],
	[/niwrc\.org\/mmiwr/i, 'moved'],
	[/nafoa\.org\/job-board/i, 'dead'],
	[/nihb\.org\/resources\//i, 'dead'],
	[/data\.ca\.gov\/dataset\/california-grants-portal/i, 'moved'],
	[/ndngirlsbookclub\.org\/about/i, 'dead'],
	[/indigenouswomenhike\.com/i, 'private site'],
	[/tumblr\.com\/truetotradition/i, 'dead'],
	[/youtube\.com\/channel\/HeydayBooks/i, 'dead'],
	[/twitter\.com\/NNCMagazine/i, 'moved to x.com'],
	[/linkedin\.com\/company\/hozhonigo-consulting/i, 'moved'],
	[/indcollab\.com\/index\.html/i, 'moved'],
	[/wallis-annenberg-stadium\/20/i, 'dead'],
	[/townofwindsor\.com/i, 'moved to .ca.gov'],
	[/uihs\.org\/wp-content\/uploads\/2021\/11\/logo-01/i, 'dead'],
	[/miramarcollege\.edu/i, 'DNS failure'],
	[/csulb\.edu\/ais['"]/i, 'moved'],
	[/riversidecvb\.com\/conventioncenter/i, 'moved'],
	[/maidu_museum_historic_site(\/events_exhibits)?['"]/i, 'old roseville.ca.us paths give 502'],
	[/1FAIpQLSe0xgl7S7v-vRKfIbKlI9F3ZdEfmgx5xxi-nJ7n5G2KO8SXGg/, 'vendor form closed']
];

// Toolbox link fixes the R2-only audit script makes after seeding.
const AUDIT_SCRIPT = 'scripts/audit-toolbox-content.ts';
const TOOLBOX_SEEDS = ['scripts/seed-coils.js', 'scripts/toolbox-foundation-seed.js'];

describe('seed data links', () => {
	it.each(SEED_FILES)('%s has no known-bad address', (file) => {
		const text = readFileSync(join(process.cwd(), file), 'utf-8');
		for (const [pattern, why] of BANNED) {
			expect(pattern.test(text), `${file}: ${pattern} (${why})`).toBe(false);
		}
	});

	it('carries every link the toolbox audit script sets, so a plain seed needs no audit run', () => {
		const audit = readFileSync(join(process.cwd(), AUDIT_SCRIPT), 'utf-8');
		const seeds = TOOLBOX_SEEDS.map((file) =>
			readFileSync(join(process.cwd(), file), 'utf-8')
		).join('\n');
		const urls = [...audit.matchAll(/externalUrl:\s*'([^']+)'/g)].map((match) => match[1]);
		expect(urls.length).toBeGreaterThan(5);
		for (const url of urls) expect(seeds, url).toContain(`'${url}'`);
	});
});
