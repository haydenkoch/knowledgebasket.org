import { getAccountQuickCounts } from '$lib/server/personalization';
import { listUserOrganizationClaims, listUserOrganizations } from '$lib/server/organization-access';

export async function getAccountDashboard(userId: string) {
	const [counts, organizations, claims] = await Promise.all([
		getAccountQuickCounts(userId),
		listUserOrganizations(userId),
		listUserOrganizationClaims(userId)
	]);
	return { counts, organizations, claims, unreadCount: counts.unreadNotifications };
}
