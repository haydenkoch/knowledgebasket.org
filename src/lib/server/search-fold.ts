import { and, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { FOLD_FROM, FOLD_TO, typedWords } from '$lib/search/fold';
import { organizations } from './db/schema/organizations';

/** `foldText` for a short column. */
export const fold = (value: SQLWrapper) =>
	sql`translate(lower(${value}), ${FOLD_FROM}, ${FOLD_TO})`;

/** Rows where every typed word is in one of these columns, whatever the accents or apostrophes. */
export function matchesWords(search: string, columns: SQLWrapper[]): SQL | undefined {
	if (!search.trim()) return undefined;
	const words = typedWords(search);
	if (!words.length) return sql`false`;
	return and(
		...words.map((word) =>
			or(...columns.map((column) => sql`strpos(${fold(column)}, ${word}) > 0`))
		)
	);
}

/** The name of the organization a listing is linked to. */
export const linkedOrganization = (organizationId: SQLWrapper) =>
	sql`(select ${organizations.name} from ${organizations} where ${organizations.id} = ${organizationId})`;
