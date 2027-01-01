import { expect, it } from 'vitest';
import {
	getEventCostBucket,
	getEventPricingSummary,
	readPricingTiers
} from '../src/lib/utils/event-pricing';

// "Free" anywhere in the cost text used to win over a stated price, so a $20
// event with free entry for members showed a Free badge, "Register for free",
// and sat under the Free filter.
it('a priced event is not labelled free because its cost text mentions free', () => {
	const ticketed = { cost: '$20 general, members free' };
	expect(getEventCostBucket(ticketed)).toBe('under-25');
	expect(getEventPricingSummary(ticketed).isFree).toBe(false);
	expect(getEventCostBucket({ cost: 'Free parking', priceMin: 15 })).toBe('under-25');
});

it('free events stay free', () => {
	expect(getEventCostBucket({ cost: 'Free' })).toBe('free');
	expect(getEventCostBucket({ cost: 'Free to $40', priceMin: 0, priceMax: 40 })).toBe('free');
	expect(getEventCostBucket({ cost: 'Free, registration required' })).toBe('free');
});

it('keeps the whole price list when a saved tier uses a dollar string', () => {
	const pricingTiers = readPricingTiers([
		{ label: 'Early bird', price: '$25' },
		{ label: 'Standard', price: 40 }
	]);
	expect(getEventPricingSummary({ pricingTiers: pricingTiers ?? undefined })).toMatchObject({
		minPrice: 25,
		maxPrice: 40,
		pricingTiers: [
			{ label: 'Early bird', price: 25 },
			{ label: 'Standard', price: 40 }
		]
	});
});
