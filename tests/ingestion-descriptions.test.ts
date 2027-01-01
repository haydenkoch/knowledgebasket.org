import { describe, expect, it } from 'vitest';

import { listingText } from '../src/lib/server/ingestion/descriptions';

describe('a description keeps only the listing text', () => {
	it.each([
		['Send a resume. Email: jobs@example.org', 'Send a resume.'],
		['Send a resume. Email: jobs@example.org. Closes soon.', 'Send a resume. Closes soon.'],
		['Open to all. Phone: (707) 555-0134. Bring a chair.', 'Open to all. Bring a chair.'],
		['For more information call 707-555-0134.', 'For more information.'],
		['For details, call 707.555.0134 or email staff@example.org.', 'For details.'],
		['Call 707 555 0134 for details.', 'Call for details.'],
		['Register by phone at (707) 555-0134 before May 5.', 'Register by phone before May 5.'],
		['You can email staff@example.org to register.', 'You can email to register.'],
		['Ask Example Person (staff@example.org) for a form.', 'Ask Example Person for a form.'],
		['Ask Example Person at 707-555-0134 x12 for a form.', 'Ask Example Person for a form.'],
		['Dinner at 5 pm. Tel. +1 707 555 0134 | Fax 707-555-0135', 'Dinner at 5 pm.'],
		['Phone: 707-555-0134, Email: a@example.org, Room 12', 'Room 12'],
		['Office phone: 555-0134. Doors open at noon.', 'Doors open at noon.'],
		['Text 7075550134 to join.', 'Text to join.'],
		['Overseas: +44 20 7946 0958.', 'Overseas.'],
		[
			'Please contact us at staff@example.org.\nLunch is served.',
			'Please contact us.\nLunch is served.'
		],
		['P: 707-555-0134\nF: 707-555-0135\nLunch is served.', 'Lunch is served.'],
		[
			'<p>Write to <a href="mailto:a@example.org">a@example.org</a> today.</p>',
			'<p>Write today.</p>'
		],
		['<a href="tel:+17075550134">Call us</a> today.', 'Call us today.'],
		['Email a@example.org, b@example.org and c@example.org by Friday.', 'Email by Friday.'],
		['Email a@example.org. Or call 707-555-0134. Thanks.', 'Thanks.'],
		['Example Person - 707-555-0134 - Room 5', 'Example Person - Room 5'],
		['Example Person - 707-555-0134 Room 5', 'Example Person - Room 5'],
		['Apply by fax: 707-555-0134 or in person.', 'Apply by fax or in person.'],
		[
			'Contact Email: a@example.org Contact Phone: 707-555-0134 Department: Health',
			'Department: Health'
		],
		['Call/text 707-555-0134.\nLunch is served.', 'Lunch is served.'],
		['Questions? Toll free: (800) 555-0134', 'Questions?'],
		['Example, CA 95501 707-555-0134', 'Example, CA 95501'],
		[
			'Send your application by fax or email: <strong>jobs@example.org</strong>.',
			'Send your application by fax.'
		],
		['Email: <span><b>jobs@example.org.</b></span> Closes soon.', 'Closes soon.'],
		['<p>Open to all.</p><p>Phone: <em>707-555-0134</em></p>', '<p>Open to all.</p><p></p>'],
		['<p>707-555-0134</p>', null],
		['707-555-0134', null],
		['staff@example.org', null]
	])('%j', (text, expected) => {
		expect(listingText(text)).toBe(expected);
	});

	it.each([
		'Closes 05-06-2027 at 5:00 PM, or 2027-05-06. Starts 5/6/2027 - 5/8/2027.',
		'Awards of $250,000 to $1,500,000. Pay is $200.500.1000 or $23.50-31.75 an hour.',
		'Funding opportunity HHS-2027-IHS-TPI-0001, CFDA 93.123, grant no. 707-555-0134.',
		'Opportunity number: 2027-555-0134. Requisition 7075550134. Case 20275550134.',
		'Mail to 100 Main Street, Example, CA 95501-1234.',
		'Meeting ID: 707-555-0134. See 1-2-3. Ages +18 20 30.',
		'See https://example.org/707-555-0134/a@example.org?tel=707-555-0134 for more.',
		'<a href="https://example.org/call/707-555-0134">Read more</a>',
		'Grant no. <b>707-555-0134</b> ( ) is open.',
		'Call for artists! Contact hours: 20. Email us your work. Phone lines open.',
		'Serving 555-0134 people, 1234567890 units, ages 18-24, 2027-2028.',
		'Follow @example or read example.org/a.',
		'  Spacing,  and ( ) marks — kept as they were , '
	])('leaves %j alone', (text) => {
		expect(listingText(text)).toBe(text);
	});

	it('keeps an empty description empty and reads a long one quickly', () => {
		expect(listingText(null)).toBeNull();
		expect(listingText('')).toBe('');
		for (const part of [
			'a.',
			'phone number ',
			'please ',
			'+1-1-1-1 ',
			'call ',
			'707-555 ',
			'a@',
			'<a ',
			'<a href="tel:1">',
			'<b>a@b.co',
			'( ',
			'+1 ',
			'or , ',
			'a-',
			' ',
			'\n'
		]) {
			const text = part.repeat(10_000) + '!';
			const start = performance.now();
			listingText(text);
			expect(performance.now() - start, part).toBeLessThan(1000);
		}
	});
});
