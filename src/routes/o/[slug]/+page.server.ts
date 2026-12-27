import { getOrganizationBySlug } from '$lib/server/organizations';
import { toPublicOrganization } from '$lib/server/public-item';
import { getUpcomingEventsByOrganizationId } from '$lib/server/events';
import { getFundingByOrganizationId } from '$lib/server/funding';
import { getJobsByOrganizationId } from '$lib/server/jobs';
import { getBusinessesByOrganizationId } from '$lib/server/red-pages';
import { getResourcesByOrganizationId } from '$lib/server/toolbox';
import { getVenuesByOrganizationId } from '$lib/server/venues';
import {
	canManageOrganization,
	ClaimError,
	cancelOrganizationClaimRequest,
	createOrganizationClaimRequest,
	getUserOrganizationClaimStatus,
	getUserOrganizationMembership,
	listOrganizationMembers
} from '$lib/server/organization-access';
import {
	followOrganization,
	isFollowingOrganization,
	unfollowOrganization
} from '$lib/server/personalization';
import { env } from '$env/dynamic/private';
import { error, fail } from '@sveltejs/kit';

export async function load({ params, locals }) {
	const organization = await getOrganizationBySlug(params.slug);
	if (!organization) throw error(404, 'Organization not found');
	const user = locals?.user ?? null;

	const [
		events,
		funding,
		jobs,
		redpages,
		toolbox,
		venues,
		membership,
		viewerClaimStatus,
		isFollowing,
		members
	] = await Promise.all([
		getUpcomingEventsByOrganizationId(organization.id),
		getFundingByOrganizationId(organization.id),
		getJobsByOrganizationId(organization.id),
		getBusinessesByOrganizationId(organization.id),
		getResourcesByOrganizationId(organization.id),
		getVenuesByOrganizationId(organization.id),
		user ? getUserOrganizationMembership(user.id, organization.id) : Promise.resolve(null),
		getUserOrganizationClaimStatus(user?.id, organization.id),
		isFollowingOrganization(user?.id, organization.id),
		listOrganizationMembers(organization.id)
	]);

	return {
		organization: toPublicOrganization(organization),
		viewerMembershipRole: membership?.role ?? null,
		viewerClaimStatus,
		isFollowing,
		// Only the fact leaves the server: a claim is not offered once someone owns the page.
		hasOwner: members.some((member) => member.role === 'owner'),
		canManageOrganization: canManageOrganization(membership?.role),
		mapboxToken: env.MAPBOX_ACCESS_TOKEN ?? env.MAPBOX_TOKEN ?? null,
		collections: {
			events,
			funding,
			jobs,
			redpages,
			toolbox,
			venues
		}
	};
}

export const actions = {
	toggleFollow: async ({ locals, params }) => {
		if (!locals.user) {
			return fail(401, { error: 'Sign in to follow organizations.' });
		}

		const organization = await getOrganizationBySlug(params.slug);
		if (!organization) return fail(404, { error: 'Organization not found.' });

		const currentlyFollowing = await isFollowingOrganization(locals.user.id, organization.id);
		if (currentlyFollowing) {
			await unfollowOrganization(locals.user.id, organization.id);
		} else {
			await followOrganization(locals.user.id, organization.id);
		}

		return { success: true, following: !currentlyFollowing };
	},
	createClaim: async ({ locals, params, request }) => {
		if (!locals.user) {
			return fail(401, { error: 'Sign in to claim an organization.' });
		}

		const organization = await getOrganizationBySlug(params.slug);
		if (!organization) return fail(404, { error: 'Organization not found.' });

		const formData = await request.formData();
		const evidence = formData.get('evidence')?.toString().trim() ?? '';
		if (!evidence) {
			return fail(400, {
				error: 'Say how you are connected to this organization so staff can review the claim.'
			});
		}

		try {
			await createOrganizationClaimRequest({
				organizationId: organization.id,
				requesterUserId: locals.user.id,
				requestedEmail: locals.user.email,
				evidence
			});
		} catch (err) {
			if (!(err instanceof ClaimError)) throw err;
			return fail(400, { error: err.message });
		}

		return { success: true };
	},
	cancelClaim: async ({ locals, params }) => {
		if (!locals.user) {
			return fail(401, { error: 'Sign in to manage organization claims.' });
		}

		const organization = await getOrganizationBySlug(params.slug);
		if (!organization) return fail(404, { error: 'Organization not found.' });

		await cancelOrganizationClaimRequest({
			organizationId: organization.id,
			requesterUserId: locals.user.id
		});

		return { success: true };
	}
};
