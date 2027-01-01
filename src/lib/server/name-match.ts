import { sql, type AnyColumn } from 'drizzle-orm';

/**
 * Rows whose whole name appears inside `name`: "Bear River Casino" for "Bear River Casino Resort".
 * `name` is already lower case with single spaces. Very short names say too little to count.
 */
export const nameWithin = (column: AnyColumn, name: string) =>
	sql`(length(${column}) >= 5 and position(' ' || trim(regexp_replace(replace(lower(${column}), '&', ' and '), '[^a-z0-9]+', ' ', 'g')) || ' ' in ${` ${name} `}::text) > 0)`;
