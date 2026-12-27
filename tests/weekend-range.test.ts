import { expect, it } from 'vitest';
import { weekendRange } from '../src/lib/utils/format';

// On Sundays "This weekend" jumped to next weekend.
it.each([
	['Monday', 4, 9],
	['Friday', 8, 9],
	['Saturday', 9, 9],
	['Sunday', 10, 10]
])('on %s this weekend starts on the right day', (_day, today, start) => {
	const range = weekendRange(new Date(2027, 0, today, 15));
	expect(new Date(range.start)).toEqual(new Date(2027, 0, start));
	expect(new Date(range.end)).toEqual(new Date(2027, 0, 10, 23, 59, 59, 999));
});
