import { describe, expect, it } from 'vitest';
import type { EventItem } from '../src/lib/data/kb';
import {
	completeEventTypeGroups,
	eventAudienceCounts,
	eventAudiences,
	eventMatchesTypeSelection
} from '../src/lib/utils/event-options';

const event = (data: Partial<EventItem>): EventItem => ({
	id: 'test',
	title: 'Test',
	coil: 'events',
	...data
});
const groups = [{ id: '32', label: 'Community', tags: ['Community', 'Forum', 'Meeting'] }];

describe('WordPress event vocabulary compatibility', () => {
	it('supports new groups and historical exact labels without overwriting classifications', () => {
		const result = completeEventTypeGroups(
			[event({ types: ['Forum', 'Imported / exact label'] })],
			groups
		);
		expect(result).toHaveLength(2);
		expect(result[1].tags).toEqual(['Imported / exact label']);
	});
	it('selects a child precisely and a parent with all its descendants', () => {
		expect(eventMatchesTypeSelection(event({ types: ['Meeting'] }), ['Forum'], groups)).toBe(false);
		expect(eventMatchesTypeSelection(event({ types: ['Meeting'] }), ['Community'], groups)).toBe(
			true
		);
		expect(eventMatchesTypeSelection(event({ types: ['Meeting'] }), [], groups)).toBe(true);
	});
	it('counts multiple audiences once each, preserving literal legacy audience labels', () => {
		const values = [
			event({ audiences: ['Families', 'Teachers', 'Teachers'] }),
			event({ audience: 'Imported, exact label' })
		];
		expect(eventAudienceCounts(values)).toEqual({
			Families: 1,
			Teachers: 1,
			'Imported, exact label': 1
		});
		expect(eventAudiences(event({ audiences: [], audience: 'Old label' }))).toEqual([]);
	});
});
