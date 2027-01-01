import { loadedRevision } from '$lib/server/edit-revision';
import { publicationIssue, moderationResult } from '$lib/server/publication';
import { notifyDecision } from '$lib/server/submission-updates';
import type { PageServerLoad, Actions } from './$types';
import { siteTimeToDate } from '$lib/utils/deadline';
import { error, fail, redirect } from '@sveltejs/kit';
import {
	getEventById,
	getEventModerationTimes,
	getEventSubmissionInfo,
	updateEvent,
	rejectEvent,
	deleteEvent,
	getChildEvents,
	cloneEvent,
	SeriesCycleError
} from '$lib/server/events';
import { getOrganizationChoices } from '$lib/server/organizations';
import { getVenueChoices } from '$lib/server/venues';
import { getFeaturingList } from '$lib/server/event-lists';
import { getEventChoices } from '$lib/server/taxonomy';
import { storeCoverPicture, validateCoverPicture } from '$lib/server/editor-image';
import {
	parseString,
	eventTypeFields,
	nullableString,
	parseList,
	parsePricingTiers,
	normalizeStatus,
	validateRequired,
	validateDateOrder,
	validateHttpUrl,
	buildModerationFields
} from '$lib/server/admin-content';
import { adminActions, adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async ({ params }) => {
	const [event, orgs, vens, choices, submissionInfo, featuredBy] = await Promise.all([
		getEventById(params.id),
		getOrganizationChoices(),
		getVenueChoices(),
		getEventChoices(),
		getEventSubmissionInfo(params.id),
		getFeaturingList(params.id)
	]);
	if (!event) throw error(404, 'Event not found');
	const children = await getChildEvents(params.id);
	return {
		event: { ...event, ...submissionInfo },
		children,
		organizations: orgs,
		venues: vens,
		featuredBy,
		...choices
	};
});

export const actions: Actions = adminActions({
	update: async ({ params, request, locals }) => {
		const fd = await request.formData();
		const title = parseString(fd, 'title');
		const issues: string[] = [];
		validateRequired(issues, title, 'Add a title.');
		validateDateOrder(
			issues,
			parseString(fd, 'startDate'),
			parseString(fd, 'endDate'),
			'The event ends before it starts.'
		);
		validateHttpUrl(
			issues,
			nullableString(fd, 'eventUrl'),
			'Check the event page link. It should start with https://'
		);
		validateHttpUrl(
			issues,
			nullableString(fd, 'registrationUrl'),
			'Check the sign-up link. It should start with https://'
		);
		validateCoverPicture(issues, fd);
		validateHttpUrl(
			issues,
			nullableString(fd, 'virtualEventUrl'),
			'Check the link to join online. It should start with https://'
		);
		validateHttpUrl(
			issues,
			nullableString(fd, 'waitlistUrl'),
			'Check the waitlist link. It should start with https://'
		);
		const priceMinRaw = (fd.get('priceMin') as string | null)?.trim() ?? '';
		const priceMaxRaw = (fd.get('priceMax') as string | null)?.trim() ?? '';
		const priceMin = priceMinRaw ? Number(priceMinRaw) : null;
		const priceMax = priceMaxRaw ? Number(priceMaxRaw) : null;
		if (priceMinRaw && !Number.isFinite(priceMin))
			issues.push('Type the lowest price as a number.');
		if (priceMaxRaw && !Number.isFinite(priceMax))
			issues.push('Type the highest price as a number.');
		if (priceMin != null && priceMax != null && priceMax < priceMin) {
			issues.push('The highest price is below the lowest price.');
		}
		if (issues.length > 0) return fail(400, { error: issues[0], issues });
		const current = await getEventById(params.id);
		if (!current) return fail(404, { error: 'Event not found' });

		const pricingTiers = parsePricingTiers(fd);
		if (!pricingTiers) {
			return fail(400, { error: 'The ticket prices could not be read. Check their format.' });
		}

		const tags = parseList(fd, 'tags') ?? [];

		const pictureProblem = await storeCoverPicture(fd, 'events');
		if (pictureProblem) return fail(400, { error: pictureProblem });

		const latStr = (fd.get('lat') as string)?.trim();
		const lngStr = (fd.get('lng') as string)?.trim();
		const lat = latStr ? parseFloat(latStr) : undefined;
		const lng = lngStr ? parseFloat(lngStr) : undefined;
		const status = normalizeStatus(
			fd.get('status'),
			['draft', 'pending', 'published', 'rejected', 'cancelled'] as const,
			'draft'
		);

		const capacityStr = (fd.get('capacity') as string)?.trim();
		const capacityNum = capacityStr ? parseInt(capacityStr, 10) : null;
		const slug = (fd.get('slug') as string | null)?.trim() || undefined;
		const imageUrlInput = (fd.get('imageUrl') as string | null)?.trim() || undefined;
		const imageUrlsRaw = (fd.get('imageUrls') as string) ?? '';
		const imageUrls = imageUrlsRaw
			? imageUrlsRaw
					.split(/\r?\n/)
					.map((s) => s.trim())
					.filter(Boolean)
			: [];

		const moderationFields = buildModerationFields(
			{ ...current, ...(await getEventModerationTimes(params.id)) },
			{
				status,
				reviewerId: locals.user?.id ?? current.reviewedById ?? null,
				rejectionReason: nullableString(fd, 'rejectionReason'),
				allowCancelled: true,
				preservePublishedOnCancel: true
			}
		);

		const changes = {
			title,
			...(slug ? { slug } : {}),
			description: (fd.get('description') as string) || null,
			location: (fd.get('location') as string) || null,
			address: (fd.get('address') as string) || null,
			region: (fd.get('region') as string) || null,
			audience: (fd.get('audience') as string) || null,
			cost: (fd.get('cost') as string) || null,
			eventUrl: (fd.get('eventUrl') as string) || null,
			startDate: (fd.get('startDate') as string)
				? siteTimeToDate(fd.get('startDate') as string)
				: null,
			endDate: (fd.get('endDate') as string) ? siteTimeToDate(fd.get('endDate') as string) : null,
			hostOrg: (fd.get('hostOrg') as string) || null,
			...eventTypeFields(fd, current),
			organizationId: (fd.get('organizationId') as string) || null,
			venueId: (fd.get('venueId') as string) || null,
			parentEventId: (fd.get('parentEventId') as string) || null,
			registrationUrl: (fd.get('registrationUrl') as string) || null,
			registrationDeadline: (fd.get('registrationDeadline') as string)
				? siteTimeToDate(fd.get('registrationDeadline') as string)
				: null,
			eventFormat: (fd.get('eventFormat') as string) || null,
			doorsOpenAt: (fd.get('doorsOpenAt') as string)
				? siteTimeToDate(fd.get('doorsOpenAt') as string)
				: null,
			capacity: Number.isInteger(capacityNum) && capacityNum! >= 0 ? capacityNum : null,
			soldOut: fd.has('soldOut'),
			ageRestriction: (fd.get('ageRestriction') as string) || null,
			accessibilityNotes: (fd.get('accessibilityNotes') as string) || null,
			virtualEventUrl: (fd.get('virtualEventUrl') as string) || null,
			waitlistUrl: (fd.get('waitlistUrl') as string) || null,
			imageUrls: imageUrls.length > 0 ? imageUrls : null,
			contactEmail: (fd.get('contactEmail') as string) || null,
			contactName: (fd.get('contactName') as string) || null,
			contactPhone: (fd.get('contactPhone') as string) || null,
			adminNotes: (fd.get('adminNotes') as string) || null,
			tags: tags.length > 0 ? tags : null,
			isAllDay: fd.has('isAllDay'),
			featured: fd.has('featured'),
			pricingTiers,
			priceMin,
			priceMax,
			imageUrl: imageUrlInput ?? null,
			lat: Number.isFinite(lat) ? lat! : null,
			lng: Number.isFinite(lng) ? lng! : null,
			...moderationFields,
			unlisted: fd.has('unlisted')
		};
		if (status === 'published' && (current.status !== 'published' || !changes.unlisted)) {
			const issue = publicationIssue({ ...changes, kind: 'events' });
			if (issue) return fail(400, { error: issue });
		}
		let saved;
		try {
			saved = await updateEvent(params.id, changes, undefined, {
				status: current.status,
				updatedAt: loadedRevision(fd)
			});
		} catch (err) {
			if (err instanceof SeriesCycleError) return fail(409, { error: err.message });
			throw err;
		}
		if (!saved)
			return fail(409, {
				error: 'This was saved somewhere else first. Copy your changes before you reload.'
			});

		await notifyDecision(current, status);
		return { success: true };
	},
	reject: async ({ params, request, locals }) => {
		const fd = await request.formData();
		const reason = fd.get('reason') as string | null;
		return moderationResult(rejectEvent(params.id, locals.user!.id, reason ?? undefined));
	},
	delete: async ({ params }) => {
		await deleteEvent(params.id);
		throw redirect(303, '/admin/events');
	},
	clone: async ({ params }) => {
		const cloned = await cloneEvent(params.id);
		if (!cloned)
			return fail(404, { error: 'This event was deleted, so there is nothing to copy.' });
		throw redirect(303, '/admin/events/' + cloned.id);
	}
});
