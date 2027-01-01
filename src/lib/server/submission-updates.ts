import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { user, notificationPreferences as preferences } from '$lib/server/db/schema';
import { createNotification } from '$lib/server/personalization';
import { sendMail } from '$lib/server/email';

type Submission = {
	status?: string | null;
	submittedById?: string | null;
	title?: string;
	name?: string;
};

export async function notifyDecision(
	before: Submission,
	status: string,
	/** The event it was combined with, when it did not get a decision of its own. */
	joined?: { title: string; slug?: string; status?: string; unlisted?: boolean }
) {
	const userId = before.submittedById;
	if (!userId || before.status !== 'pending' || (status !== 'published' && status !== 'rejected'))
		return;
	const live = joined?.status === 'published';
	const title = joined
		? live
			? 'Your event was already listed'
			: 'Your event was combined with another'
		: status === 'published'
			? 'Your submission was published'
			: 'Your submission was declined';
	const name = before.title ?? before.name ?? 'Knowledge Basket submission';
	const message = !joined
		? name
		: !live
			? // Someone else may have sent the other one in, so its title stays with staff.
				`“${name}” was combined with another submission that is waiting for review.`
			: joined.title === name
				? `“${name}” is on the site.`
				: `“${name}” was combined with “${joined.title}”, which is on the site.`;
	const link = live ? `/events/${joined?.slug ?? ''}` : joined ? undefined : '/account/privacy';
	// A delivery problem must not turn a saved review into a failed approval.
	try {
		const [recipient] = await db
			.select({
				email: user.email,
				verified: user.emailVerified,
				inApp: preferences.inAppSubmissionUpdates,
				byEmail: preferences.emailSubmissionUpdates
			})
			.from(user)
			.leftJoin(preferences, eq(preferences.userId, user.id))
			.where(eq(user.id, userId));
		if (!recipient) return;
		const deliveries: Promise<unknown>[] = [];
		if (recipient.inApp !== false)
			deliveries.push(
				createNotification({ userId, type: 'submission_update', title, message, link })
			);
		if (recipient.verified && recipient.byEmail !== false) {
			const text =
				title +
				'.\n\n' +
				message +
				(joined
					? live && !joined.unlisted
						? '\n\nYou can find it under Events on Knowledge Basket.'
						: ''
					: '\n\nSee Recent submissions in your Knowledge Basket account under Privacy.');
			const html =
				'<p>' +
				text
					.replaceAll('&', '&amp;')
					.replaceAll('<', '&lt;')
					.replaceAll('>', '&gt;')
					.replaceAll('\n', '<br>') +
				'</p>';
			deliveries.push(sendMail({ to: recipient.email, subject: title, html, text }));
		}
		await Promise.all(deliveries);
	} catch {
		console.warn('[review] Could not deliver a submission update.');
	}
}
