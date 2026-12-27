import { expect, it } from 'vitest';
import {
	mapCandidateToComparable,
	planCandidateMerge
} from '../src/lib/server/import-candidate-merge';

// A job or directory entry with a state and no region is published with the
// state as its region. The stored snapshot kept region empty, so every later
// source change to the location looked like a staff edit and was skipped.
it('a job location update applies when the region came from the state', () => {
	const first = { coil: 'jobs', title: 'Teacher', location_city: 'Tulsa', location_state: 'OK' };
	const live = { title: 'Teacher', location_city: 'Tulsa', location_state: 'OK', region: 'OK' };
	const merge = planCandidateMerge(
		'jobs',
		{ ...first, location_city: 'Tahlequah' },
		live,
		mapCandidateToComparable('jobs', first)
	);
	expect(merge.appliedFields.map((field) => field.field)).toContain('location');
	expect(merge.patch.city).toBe('Tahlequah');
});

it('a directory address update applies when the region came from the state', () => {
	const first = { coil: 'red_pages', title: 'Basket Shop', city: 'Ukiah', state: 'CA' };
	const live = { title: 'Basket Shop', city: 'Ukiah', state: 'CA', region: 'CA' };
	const merge = planCandidateMerge(
		'red_pages',
		{ ...first, city: 'Willits' },
		live,
		mapCandidateToComparable('red_pages', first)
	);
	expect(merge.preservedFields.map((field) => field.field)).toEqual([]);
	expect(merge.patch.city).toBe('Willits');
});

it('a region that staff changed is kept when the source changes its service area', () => {
	const first = {
		coil: 'red_pages',
		title: 'Basket Shop',
		city: 'Ukiah',
		state: 'CA',
		service_area: 'Statewide'
	};
	const live = { ...first, region: 'North Coast' };
	const merge = planCandidateMerge(
		'red_pages',
		{ ...first, service_area: 'Bay Area' },
		live,
		mapCandidateToComparable('red_pages', first)
	);
	expect(merge.preservedFields.map((field) => field.field)).toContain('state');
	expect(merge.patch).not.toHaveProperty('region');
});

// Sources and snapshots say `full_time`; the job editor and the public filter say `full-time`.
it('a job type is saved the way the job editor saves it, and compared as the same type', () => {
	const first = { coil: 'jobs', title: 'Teacher', job_type: 'full_time' };
	const live = { title: 'Teacher', job_type: 'full_time' };
	const snapshot = mapCandidateToComparable('jobs', first);
	expect(planCandidateMerge('jobs', first, live, snapshot).appliedFields).toEqual([]);
	const changed = planCandidateMerge('jobs', { ...first, job_type: 'part_time' }, live, snapshot);
	expect(changed.patch.jobType).toBe('part-time');
});
