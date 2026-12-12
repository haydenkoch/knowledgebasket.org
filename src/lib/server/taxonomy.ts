import {
	eventTypeTags,
	eventGeographyOptions,
	eventAudienceOptions,
	eventCostOptions,
	geographyOptions,
	jobSectorOptions,
	fundingTypeOptions,
	redPagesAreaOptions,
	redPagesServiceTypeOptions,
	toolboxCategoryOptions
} from '$lib/data/formSchema';
import { eq, asc } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { taxonomyTags, taxonomyOptions } from '$lib/server/db/schema';

export type TaxonomyTag = typeof taxonomyTags.$inferSelect;
export type TaxonomyTagInsert = typeof taxonomyTags.$inferInsert;
export type TaxonomyOption = typeof taxonomyOptions.$inferSelect;
export type TaxonomyOptionInsert = typeof taxonomyOptions.$inferInsert;

function slugify(label: string): string {
	return label
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');
}

// ── Tags ───────────────────────────────────────────────────
export async function getTags(filters?: { group?: string }): Promise<TaxonomyTag[]> {
	let q = db
		.select()
		.from(taxonomyTags)
		.orderBy(asc(taxonomyTags.sortOrder), asc(taxonomyTags.label));
	if (filters?.group) {
		q = q.where(eq(taxonomyTags.group, filters.group)) as typeof q;
	}
	return q;
}

export async function getTagById(id: string): Promise<TaxonomyTag | null> {
	const rows = await db.select().from(taxonomyTags).where(eq(taxonomyTags.id, id)).limit(1);
	return rows[0] ?? null;
}

export async function getTagBySlug(slug: string): Promise<TaxonomyTag | null> {
	const rows = await db.select().from(taxonomyTags).where(eq(taxonomyTags.slug, slug)).limit(1);
	return rows[0] ?? null;
}

async function uniqueTagSlug(base: string): Promise<string> {
	let slug = base.slice(0, 100);
	let n = 0;
	for (;;) {
		const existing = await db
			.select()
			.from(taxonomyTags)
			.where(eq(taxonomyTags.slug, slug))
			.limit(1);
		if (existing.length === 0) return slug;
		n += 1;
		slug = `${base.slice(0, 90)}-${n}`;
	}
}

export async function createTag(
	data: Omit<TaxonomyTagInsert, 'id' | 'slug' | 'createdAt' | 'updatedAt'>
): Promise<TaxonomyTag> {
	const slug = await uniqueTagSlug(slugify(data.label));
	const [row] = await db
		.insert(taxonomyTags)
		.values({
			...data,
			slug
		})
		.returning();
	if (!row) throw new Error('Failed to create tag');
	return row;
}

export async function updateTag(
	id: string,
	data: Partial<Omit<TaxonomyTagInsert, 'id' | 'createdAt' | 'updatedAt'>>
): Promise<TaxonomyTag | null> {
	const [row] = await db.update(taxonomyTags).set(data).where(eq(taxonomyTags.id, id)).returning();
	return row ?? null;
}

export async function deleteTag(id: string): Promise<boolean> {
	const deleted = await db
		.delete(taxonomyTags)
		.where(eq(taxonomyTags.id, id))
		.returning({ id: taxonomyTags.id });
	return deleted.length > 0;
}

// ── Options ─────────────────────
export async function getOptions(key: string): Promise<TaxonomyOption[]> {
	return db
		.select()
		.from(taxonomyOptions)
		.where(eq(taxonomyOptions.key, key))
		.orderBy(asc(taxonomyOptions.sortOrder), asc(taxonomyOptions.label));
}

export async function getAllOptions(): Promise<TaxonomyOption[]> {
	return db
		.select()
		.from(taxonomyOptions)
		.orderBy(asc(taxonomyOptions.key), asc(taxonomyOptions.sortOrder));
}

export async function getOptionById(id: string): Promise<TaxonomyOption | null> {
	const rows = await db.select().from(taxonomyOptions).where(eq(taxonomyOptions.id, id)).limit(1);
	return rows[0] ?? null;
}

export async function createOption(
	data: Omit<TaxonomyOptionInsert, 'id' | 'createdAt' | 'updatedAt'>
): Promise<TaxonomyOption> {
	const [row] = await db.insert(taxonomyOptions).values(data).returning();
	if (!row) throw new Error('Failed to create option');
	return row;
}

export async function updateOption(
	id: string,
	data: Partial<Omit<TaxonomyOptionInsert, 'id' | 'createdAt' | 'updatedAt'>>
): Promise<TaxonomyOption | null> {
	const [row] = await db
		.update(taxonomyOptions)
		.set(data)
		.where(eq(taxonomyOptions.id, id))
		.returning();
	return row ?? null;
}

export async function deleteOption(id: string): Promise<boolean> {
	const deleted = await db
		.delete(taxonomyOptions)
		.where(eq(taxonomyOptions.id, id))
		.returning({ id: taxonomyOptions.id });
	return deleted.length > 0;
}

export const optionLabels: Record<string, string> = {
	region: 'Region or service area',
	audience: 'Event audience',
	cost: 'Event cost',
	job_sector: 'Job sector',
	funding_type: 'Funding type',
	service_type: 'Red Pages service type',
	toolbox_category: 'Toolbox category'
};

function choices(
	options: TaxonomyOption[],
	key: string,
	defaults: readonly { value: string; label: string }[],
	...saved: (string | null | undefined)[]
) {
	const labels = new Map(defaults.map((o) => [o.value, o.label]));
	for (const option of options)
		if (option.key === key && option.value) labels.set(option.value, option.label);
	// Removing a choice should not erase it when staff edit an existing listing.
	for (const value of saved) if (value && !labels.has(value)) labels.set(value, value);
	return Array.from(labels, ([value, label]) => ({ value, label }));
}

const classifications = {
	jobs: ['job_sector', jobSectorOptions],
	funding: ['funding_type', fundingTypeOptions],
	'red-pages': ['service_type', redPagesServiceTypeOptions],
	toolbox: ['toolbox_category', toolboxCategoryOptions]
} as const;

export function listingChoices(
	section: keyof typeof classifications,
	options: TaxonomyOption[],
	current?: { region?: string | null; primary?: string | null; additional?: string[] | null }
) {
	const [key, defaults] = classifications[section];
	return {
		classifications: choices(
			options,
			key,
			defaults,
			current?.primary,
			...(current?.additional ?? [])
		),
		regions:
			section === 'toolbox'
				? []
				: choices(
						options,
						'region',
						section === 'red-pages' ? redPagesAreaOptions : geographyOptions,
						current?.region
					)
	};
}

export type ListingChoices = ReturnType<typeof listingChoices>;

export async function getEventChoices() {
	const [tags, options] = await Promise.all([getTags(), getAllOptions()]);
	return {
		eventTypes: [
			...new Set([
				...eventTypeTags,
				...tags.filter((tag) => tag.group !== 'topic').map((tag) => tag.label)
			])
		],
		regionOptions: choices(
			options,
			'region',
			eventGeographyOptions.filter((o) => o.value)
		),
		audienceOptions: choices(
			options,
			'audience',
			eventAudienceOptions.filter((o) => o.value)
		),
		costOptions: choices(
			options,
			'cost',
			eventCostOptions.filter((o) => o.value)
		)
	};
}
