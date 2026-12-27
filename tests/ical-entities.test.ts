import { expect, it } from 'vitest';
import { htmlToIcalText } from '../src/lib/server/ical';

// Stored descriptions are sanitized HTML, so "&" arrives as "&amp;".
it('decodes HTML entities in calendar text', () => {
	expect(
		htmlToIcalText('<p>Arts &amp; Culture&nbsp;Night &#8211; bring a &quot;dish&quot;</p>')
	).toBe('Arts & Culture Night – bring a "dish"');
});
