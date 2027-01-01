import { expect, it } from 'vitest';
import { parsePricingTiers } from '../src/lib/server/admin-content';
import { getEventPricingSummary } from '../src/lib/utils/event-pricing';

const parse = (value: string) => {
	const form = new FormData();
	form.set('pricingTiers', value);
	return parsePricingTiers(form);
};

// Any JSON was saved. A number or an empty entry then broke every page that listed the event.
it('ticket prices are saved only in the shape pages can show', () => {
	const tiers = [
		{ label: 'General', price: 20 },
		{ label: 'Elders', price: 0, sortOrder: 1 }
	];
	expect(parse(JSON.stringify(tiers))).toEqual(tiers);
	expect(getEventPricingSummary({ pricingTiers: tiers }).maxPrice).toBe(20);
	expect(parse('')).toEqual([]);
	expect(parse('[{"label":"General","price":"1,250.50"}]')).toEqual([
		{ label: 'General', price: 1250.5 }
	]);
	for (const bad of [
		'5',
		'{}',
		'[null]',
		'[{}]',
		'["$5"]',
		'[{"label":"A","price":"$5–$10"}]',
		'[{'
	])
		expect(parse(bad), bad).toBeNull();
});
