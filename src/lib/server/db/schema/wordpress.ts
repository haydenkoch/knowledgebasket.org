import { pgTable, text, bigint, unique } from 'drizzle-orm/pg-core';
import { user } from '../auth.schema';

// Temporary identity mapping while application records still live in Postgres.
// Never stores credentials or sessions. Existing user IDs remain unchanged.
export const wordpressIdentities = pgTable(
	'wordpress_identities',
	{
		site: text('site').notNull(),
		wordpressId: bigint('wordpress_id', { mode: 'number' }).notNull(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'restrict' })
	},
	(table) => [
		unique('wordpress_site_user').on(table.site, table.wordpressId),
		unique('wordpress_app_user').on(table.userId)
	]
);
