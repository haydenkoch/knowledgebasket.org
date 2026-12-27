import { describe, expect, it } from 'vitest';
import { validateCoverPicture } from '$lib/server/editor-image';
import {
	jobLevelOptions,
	jobTypeOptions,
	toolboxMediaTypeOptions,
	workArrangementOptions
} from '$lib/data/formSchema';
import {
	changedFields,
	fieldIn,
	missing,
	parseTypedDate,
	parseTypedTime,
	sectionHint,
	textToHtml,
	typedDate,
	typedTime,
	webAddress,
	withCurrent
} from '$lib/components/organisms/admin/editor-support';

describe('stored values in the listing editors', () => {
	it.each([
		[jobTypeOptions, 'full_time', 'job_type', 'Full-time'],
		[jobTypeOptions, 'Full-Time', 'job_type', 'Full-time'],
		[workArrangementOptions, 'on_site', 'work_arrangement', 'On-site'],
		[jobLevelOptions, 'principal', 'seniority', 'Principal'],
		[toolboxMediaTypeOptions, 'guide', undefined, 'Guide']
	])('keeps %# exactly as stored and shows a readable name', (options, stored, key, label) => {
		const choice = withCurrent(options, stored, key).find((option) => option.value === stored);
		expect(choice).toEqual({ value: stored, label });
	});

	it('does not repeat a listed value or offer an empty one', () => {
		const choices = withCurrent(jobTypeOptions, 'full-time', 'job_type');
		expect(choices.filter((option) => option.value === 'full-time')).toHaveLength(1);
		expect(choices.some((option) => !option.value)).toBe(false);
	});
});

describe('typed dates and times', () => {
	const today = new Date(2026, 5, 1);
	it.each([
		['Dec 3, 2026', '2026-12-03'],
		['december 3rd', '2026-12-03'],
		['3 Dec 2027', '2027-12-03'],
		['12/3/26', '2026-12-03'],
		['12/3', '2026-12-03'],
		['2026-12-03', '2026-12-03'],
		['Feb 30, 2026', null],
		['soon', null],
		['', null]
	])('reads %s', (text, value) => expect(parseTypedDate(text, today)).toBe(value));

	it.each([
		['10', '10:00'],
		['10am', '10:00'],
		['2:30 pm', '14:30'],
		['12 AM', '00:00'],
		['1430', '14:30'],
		['25:00', null],
		['13 pm', null]
	])('reads %s', (text, value) => expect(parseTypedTime(text)).toBe(value));

	it('reads back what it shows', () => {
		expect(parseTypedDate(typedDate('2026-02-06'))).toBe('2026-02-06');
		expect(parseTypedTime(typedTime('00:05'))).toBe('00:05');
	});
});

describe('changes and checks', () => {
	const field = (value: string) => ({ label: 'Location', value, text: value });
	it('lists only what changed, including cleared fields', () => {
		const before = new Map([['location', field('Oroville')]]);
		expect(changedFields(before, new Map([['location', field('Oroville')]]))).toEqual([]);
		expect(changedFields(before, new Map())).toEqual([
			{ name: 'location', label: 'Location', before: 'Oroville', after: '' }
		]);
	});
	it('treats an empty formatted paragraph as missing', () => {
		const form = new FormData();
		form.set('title', 'Clerk');
		form.set('description', '<p><br></p>');
		expect(
			missing(form, [
				['title', 'Title'],
				['description', 'Description']
			])
		).toEqual([{ field: 'description', label: 'Description', empty: true, needed: false }]);
	});
});

describe('text copied from an email or flyer', () => {
	const winter = new Date(2026, 11, 23);
	it.each([
		['Saturday, February 6', '2027-02-06'],
		['Sat Feb 6, 2027', '2027-02-06'],
		['Dec 20', '2026-12-20'],
		['Feb 6, 2026', '2026-02-06']
	])('reads the date %s', (text, date) => {
		expect(parseTypedDate(text, winter)).toBe(date);
	});
	it('reads noon', () => expect(parseTypedTime('Noon')).toBe('12:00'));
	it.each([
		['www.tribe.org/powwow', 'https://www.tribe.org/powwow'],
		['https://tribe.org', 'https://tribe.org'],
		['', ''],
		['ask at the desk', 'ask at the desk'],
		['javascript:alert(1)', 'javascript:alert(1)'],
		['/red-pages-logos/shop.jpg', '/red-pages-logos/shop.jpg']
	])('finishes only a bare web address: %s', (text, address) => {
		expect(webAddress(text)).toBe(address);
	});
	it('keeps the paragraphs of plain text and never its markup', () => {
		expect(textToHtml('One\r\ntwo\n\n<b>Three</b>')).toBe(
			'<p>One<br>two</p><p>&#60;b&#62;Three&#60;/b&#62;</p>'
		);
	});
});

describe('what a folded section holds', () => {
	const field = (label: string, text: string) => ({ label, text, value: text });
	it.each([
		[[], undefined],
		[[field('Capacity', '')], undefined],
		[[field('Capacity', '50')], 'Capacity 50'],
		[[field('Featured', 'On')], 'Featured'],
		[
			[field('City', 'Hoopa'), field('Street', '12 Long River Road'), field('Zip', '95546')],
			'3 added'
		]
	])('says it in a few words %#', (fields, hint) => {
		expect(sectionHint('Section', fields)).toBe(hint);
	});
});

describe('cover pictures', () => {
	const issuesFor = (url: string) => {
		const data = new FormData();
		data.set('imageUrl', url);
		const issues: string[] = [];
		validateCoverPicture(issues, data);
		return issues;
	};
	it('keeps web addresses and the site’s own files', () => {
		for (const url of ['', 'https://example.com/a.jpg', '/red-pages-logos/numa-designs.jpg'])
			expect(issuesFor(url)).toEqual([]);
	});
	it('refuses anything else', () => {
		for (const url of [
			'javascript:alert(1)',
			'//other.example/a.jpg',
			'/\\other.example/a.jpg',
			'a.jpg'
		])
			expect(issuesFor(url)).toHaveLength(1);
	});
});

describe('messages about a listing', () => {
	it.each([
		['The highest price is below the lowest price.', 'priceMin'],
		['The highest amount is below the lowest amount.', 'amountMin'],
		['The highest pay is below the lowest pay.', 'compensationMin']
	])('“%s” leads to its field', (message, field) => {
		expect(fieldIn(message)).toBe(field);
	});
});
