import type { PageServerLoad, Actions } from './$types';
import { fail, redirect } from '@sveltejs/kit';
import { newListingState } from '$lib/server/publication';
import { createEvent, SeriesCycleError } from '$lib/server/events';
import { getOrganizationChoices } from '$lib/server/organizations';
import { getVenueChoices } from '$lib/server/venues';
import { getEventChoices } from '$lib/server/taxonomy';
import { storeCoverPicture, validateCoverPicture } from '$lib/server/editor-image';
import {
	eventTypeFields,
	parseString,
	nullableString,
	parseList,
	parsePricingTiers,
	validateRequired,
	validateDateOrder,
	validateHttpUrl
} from '$lib/server/admin-content';
import { adminActions, adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async () => {
	const [orgs, vens, choices] = await Promise.all([
		getOrganizationChoices(),
		getVenueChoices(),
		getEventChoices()
	]);
	return {
		organizations: orgs,
		venues: vens,
		...choices
	};
});

export const actions: Actions = adminActions({
	default: async ({ request, locals }) => {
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
		const state = newListingState('events', fd, locals.user?.id);
		if (state.issue) return fail(400, { error: state.issue });

		const pricingTiers = parsePricingTiers(fd);
		if (!pricingTiers) {
			return fail(400, { error: 'The ticket prices could not be read. Check their format.' });
		}

		const tags = parseList(fd, 'tags') ?? [];
		const { type, types } = eventTypeFields(fd);

		const pictureProblem = await storeCoverPicture(fd, 'events');
		if (pictureProblem) return fail(400, { error: pictureProblem });

		const latStr = (fd.get('lat') as string)?.trim();
		const lngStr = (fd.get('lng') as string)?.trim();
		const lat = latStr ? parseFloat(latStr) : undefined;
		const lng = lngStr ? parseFloat(lngStr) : undefined;

		const capacityStr = (fd.get('capacity') as string)?.trim();
		const capacityNum = capacityStr ? parseInt(capacityStr, 10) : undefined;
		const imageUrlInput = nullableString(fd, 'imageUrl') ?? undefined;
		const imageUrlsRaw = (fd.get('imageUrls') as string) ?? '';
		const imageUrls = imageUrlsRaw
			? imageUrlsRaw
					.split(/\r?\n/)
					.map((s) => s.trim())
					.filter(Boolean)
			: [];

		let event;
		try {
			event = await createEvent({
				title,
				description: (fd.get('description') as string) || undefined,
				location: (fd.get('location') as string) || undefined,
				address: (fd.get('address') as string) || undefined,
				region: (fd.get('region') as string) || undefined,
				lat: Number.isFinite(lat) ? lat : undefined,
				lng: Number.isFinite(lng) ? lng : undefined,
				audience: (fd.get('audience') as string) || undefined,
				cost: (fd.get('cost') as string) || undefined,
				eventUrl: (fd.get('eventUrl') as string) || undefined,
				startDate: (fd.get('startDate') as string) || undefined,
				endDate: (fd.get('endDate') as string) || undefined,
				hostOrg: (fd.get('hostOrg') as string) || undefined,
				type: type ?? undefined,
				types: types ?? undefined,
				organizationId: (fd.get('organizationId') as string) || undefined,
				venueId: (fd.get('venueId') as string) || undefined,
				parentEventId: (fd.get('parentEventId') as string) || undefined,
				registrationUrl: (fd.get('registrationUrl') as string) || undefined,
				registrationDeadline: (fd.get('registrationDeadline') as string) || undefined,
				eventFormat: (fd.get('eventFormat') as string) || undefined,
				doorsOpenAt: (fd.get('doorsOpenAt') as string) || undefined,
				capacity: Number.isInteger(capacityNum) && capacityNum! >= 0 ? capacityNum : undefined,
				soldOut: fd.has('soldOut'),
				ageRestriction: (fd.get('ageRestriction') as string) || undefined,
				accessibilityNotes: (fd.get('accessibilityNotes') as string) || undefined,
				virtualEventUrl: (fd.get('virtualEventUrl') as string) || undefined,
				waitlistUrl: (fd.get('waitlistUrl') as string) || undefined,
				imageUrls: imageUrls.length > 0 ? imageUrls : undefined,
				contactEmail: (fd.get('contactEmail') as string) || undefined,
				contactName: (fd.get('contactName') as string) || undefined,
				contactPhone: (fd.get('contactPhone') as string) || undefined,
				adminNotes: (fd.get('adminNotes') as string) || undefined,
				tags: tags.length > 0 ? tags : undefined,
				isAllDay: fd.has('isAllDay'),
				pricingTiers,
				priceMin: priceMin ?? undefined,
				priceMax: priceMax ?? undefined,
				imageUrl: imageUrlInput,
				submittedById: locals.user?.id,
				...state.fields,
				source: 'admin',
				featured: fd.has('featured'),
				unlisted: fd.has('unlisted')
			});
		} catch (err) {
			if (err instanceof SeriesCycleError) return fail(409, { error: err.message });
			throw err;
		}

		throw redirect(303, `/admin/events/${event.id}`);
	}
});
