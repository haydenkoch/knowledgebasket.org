import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { privacyRequests as requests } from '$lib/server/db/schema';
import { getPrivacyRequestsSchemaHealth } from '$lib/server/privacy-schema';

const open = and(
	inArray(requests.requestType, ['correct_content', 'remove_content', 'opt_out_marketing']),
	inArray(requests.status, ['submitted', 'in_review'])
);

export async function openPrivacyCount() {
	if (!(await getPrivacyRequestsSchemaHealth()).ok) return null;
	return db.$count(requests, open);
}

export function pendingPrivacyRequests() {
	return db
		.select({
			id: requests.id,
			type: requests.requestType,
			subject: requests.subject,
			message: sql<string | null>`${requests.details}->>'message'`,
			url: sql<string | null>`${requests.details}->>'contentUrl'`,
			requestedAt: requests.requestedAt
		})
		.from(requests)
		.where(open)
		.orderBy(requests.requestedAt);
}

export async function resolvePrivacyRequest(
	id: string,
	status: 'fulfilled' | 'declined',
	response: string,
	reviewerId: string
) {
	const [resolved] = await db
		.update(requests)
		.set({
			status,
			resolutionNotes: response,
			fulfilledAt: status === 'fulfilled' ? new Date() : null,
			details: sql`${requests.details} || jsonb_build_object('reviewedById', ${reviewerId}::text)`
		})
		.where(and(eq(requests.id, id), open))
		.returning({ id: requests.id });
	return resolved;
}
