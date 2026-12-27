import { expect, it } from 'vitest';
import { parseNumberLike } from '../src/lib/server/ingestion/shared';

// Amounts written with a size word lost it: "up to $10k" became 10 dollars.
it('reads thousands and millions written as k, m or words', () => {
	expect(parseNumberLike('up to $10k')).toBe(10_000);
	expect(parseNumberLike('$2.5 million')).toBe(2_500_000);
	expect(parseNumberLike('1.2M')).toBe(1_200_000);
	expect(parseNumberLike('25 thousand')).toBe(25_000);
});

it('leaves plain amounts and unrelated words alone', () => {
	expect(parseNumberLike('$5,000')).toBe(5000);
	expect(parseNumberLike(1200)).toBe(1200);
	expect(parseNumberLike('$40 per month')).toBe(40);
	expect(parseNumberLike('3 km')).toBe(3);
	expect(parseNumberLike('none')).toBeNull();
});
