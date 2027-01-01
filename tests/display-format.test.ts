import { describe, expect, it } from 'vitest';

import { excerptText, stripHtml } from '../src/lib/utils/format';
import { isFundingClosed } from '../src/lib/utils/funding-status';
import {
	eligibilityTypeValue,
	formatDisplayDate,
	formatDisplayDateTime,
	formatDisplayValue,
	humanizeIdentifier
} from '../src/lib/utils/display';

describe('display formatting', () => {
	it('keeps UTC midnight dates on the intended calendar day', () => {
		expect(formatDisplayDate('2026-06-15T00:00:00.000Z')).toBe('Jun 15, 2026');
		expect(formatDisplayValue('2026-06-15T00:00:00.000Z', { key: 'applicationDeadline' })).toBe(
			'Jun 15, 2026'
		);
	});

	it('formats enum-like job metadata into readable labels', () => {
		expect(formatDisplayValue('full_time', { key: 'jobType' })).toBe('Full-time');
		expect(formatDisplayValue('in_office', { key: 'workArrangement' })).toBe('In-office');
		expect(formatDisplayValue('economic-development', { key: 'sector' })).toBe(
			'Economic Development'
		);
	});

	it('formats funding statuses and eligibility values into readable labels', () => {
		expect(formatDisplayValue('open', { key: 'applicationStatus' })).toBe('Open');
		expect(formatDisplayValue('tribal_gov', { key: 'eligibilityType' })).toBe('Tribal government');
		expect(
			formatDisplayValue(['nonprofit', 'tribal_gov', 'individual'], { key: 'eligibilityType' })
		).toBe('Nonprofit, Tribal government, Individual');
		// The editor shows the name and stores the value; free words stay as typed.
		expect(eligibilityTypeValue('Tribal government')).toBe('tribal_gov');
		expect(eligibilityTypeValue('Undergraduate students')).toBe('Undergraduate students');
		expect(eligibilityTypeValue(null)).toBeNull();
	});

	it('formats datetime fields with time for admin metadata', () => {
		expect(formatDisplayDateTime('2026-06-15T18:45:00.000Z')).toContain('2026');
		expect(formatDisplayValue('2026-06-15T18:45:00.000Z', { key: 'publishedAt' })).toContain(
			'2026'
		);
	});

	it('humanizes fallback identifiers when no explicit label map exists', () => {
		expect(humanizeIdentifier('job_type')).toBe('Job type');
		expect(formatDisplayValue('pending_review')).toBe('Pending review');
	});
});

describe('funding availability on cards and detail pages', () => {
	const deadline = '2000-01-01T00:00:00Z';

	it('does not advertise an expired application as open', () => {
		expect(isFundingClosed({ applicationStatus: 'Open', deadline })).toBe(true);
		expect(isFundingClosed({ applicationStatus: 'Open' })).toBe(false);
	});

	it('keeps rolling rounds available unless the listing has closed', () => {
		const rolling = { applicationStatus: 'Rolling / Ongoing', deadline };
		expect(isFundingClosed(rolling)).toBe(false);
		expect(isFundingClosed({ ...rolling, status: 'closed' })).toBe(true);
		expect(isFundingClosed({ applicationStatus: 'Closed' })).toBe(true);
	});
});

describe('card excerpts', () => {
	it('closes the gap a removed tag leaves before punctuation, for display only', () => {
		const html = '<p>Join <strong>Circle 1</strong>, a gathering for <em>weavers</em>. Free!</p>';

		expect(excerptText(html)).toBe('Join Circle 1, a gathering for weavers. Free!');
		expect(excerptText('Doors <b>6 pm</b> : bring a chair <i>please</i> !')).toBe(
			'Doors 6 pm: bring a chair please!'
		);
		// Imports and stored text still get the old output.
		expect(stripHtml(html)).toBe('Join Circle 1 , a gathering for weavers . Free!');
	});

	it('leaves numbers, ellipses and ordinary text alone', () => {
		expect(excerptText('Costs .5 percent and so on ... really')).toBe(
			'Costs .5 percent and so on ... really'
		);
		expect(excerptText('Plain text, already fine.')).toBe('Plain text, already fine.');
	});
});
