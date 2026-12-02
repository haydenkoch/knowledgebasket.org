// Generate the migration contract from the existing application schema.
// Run with Node --import tsx. Stdout only; no database or files are changed.
import { getTableColumns, getTableName } from 'drizzle-orm';
import { events } from '../src/lib/server/db/schema/events.ts';
import { organizations } from '../src/lib/server/db/schema/organizations.ts';
import { venues } from '../src/lib/server/db/schema/venues.ts';
import { funding } from '../src/lib/server/db/schema/funding.ts';
import { jobs } from '../src/lib/server/db/schema/jobs.ts';
import { toolboxResources } from '../src/lib/server/db/schema/toolbox.ts';
import { redPagesBusinesses } from '../src/lib/server/db/schema/red-pages.ts';

const tables = {
	organizations,
	venues,
	events,
	funding,
	jobs,
	toolbox: toolboxResources,
	redpages: redPagesBusinesses
};
const labels = {
	organizations: 'Organizations',
	venues: 'Venues',
	events: 'Events',
	funding: 'Funding',
	jobs: 'Jobs',
	toolbox: 'Toolbox',
	redpages: 'Red Pages'
};
const privateFields = new Set([
	'adminNotes',
	'rejectionReason',
	'submittedById',
	'reviewedById',
	'verifiedById',
	'verificationNotes'
]);
const references = { organizationId: 'organizations', venueId: 'venues', parentEventId: 'events' };
const systemFields = new Set([
	'id',
	'slug',
	'title',
	'name',
	'description',
	'status',
	'createdAt',
	'updatedAt'
]);
const entities = Object.fromEntries(
	Object.entries(tables).map(([kind, table]) => [
		kind,
		{
			label: labels[kind],
			postType: `kb_${kind}`,
			table: getTableName(table),
			titleField: ['organizations', 'venues', 'redpages'].includes(kind) ? 'name' : 'title',
			fields: Object.fromEntries(
				Object.entries(getTableColumns(table)).map(([name, column]) => {
					const config = {
						type: column.dataType,
						format: column.columnType === 'PgUUID' ? 'uuid' : undefined,
						required: column.notNull,
						private: privateFields.has(name),
						editable: !systemFields.has(name),
						reference: references[name]
					};
					if (
						column.default !== undefined &&
						(column.default === null ||
							['string', 'number', 'boolean'].includes(typeof column.default) ||
							Array.isArray(column.default) ||
							Object.getPrototypeOf(column.default) === Object.prototype)
					) {
						config.default = column.default;
					}
					return [name, config];
				})
			)
		}
	])
);
// WordPress-only, revisioned editorial fields; legacy database columns stay intact.
for (const name of ['eventTypeIds', 'audienceIds', 'topicIds', 'regionIds']) {
	entities.events.fields[name] = { type: 'array', required: false, private: false, editable: true };
}
for (const name of ['overrideVenueDetails', 'registrationRequired']) {
	entities.events.fields[name] = { type: 'boolean', required: false, private: false, editable: true };
}
entities.events.fields.pricingMode = { type: 'string', required: false, private: false, editable: true };
console.log(JSON.stringify({ version: 1, entities }, null, 2));
