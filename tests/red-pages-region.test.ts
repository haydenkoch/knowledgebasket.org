import { expect, it } from 'vitest';
import { redPagesRegion } from '$lib/server/import-candidate-merge';

// Visitors see and filter by region, so a source that only gives a service area must fill it.
it('an imported business gets its region from the service area before its state', () => {
	expect(redPagesRegion({ service_area: 'Northern California', state: 'CA' })).toBe(
		'Northern California'
	);
	expect(redPagesRegion({ region: 'Bay Area', service_area: 'Statewide' })).toBe('Bay Area');
	expect(redPagesRegion({ state: 'CA' })).toBe('CA');
	expect(redPagesRegion({})).toBeNull();
});
