/**
 * Keeps a description to the listing text. Readers follow the link for contact details, so email
 * addresses and phone numbers are taken out, with the label or joining word that led to each one.
 */

// Web addresses and markup are matched first so that nothing inside them is read as a contact.
const KEEP =
	/(?:https?:\/\/|www\.)[^\s<>"]+|(?<![\w@.-])[a-z\d-]+(?:\.[a-z\d-]+)*\.[a-z]{2,}\/[^\s<>"]*|<\/?[a-z][a-z\d]*(?:\s[^<>]{0,2000})?>/
		.source;
const EMAIL = /(?<![\w.+%-])(?:mailto:)?[\w.+%-]{1,64}@[a-z\d-]+(?:\.[a-z\d-]+)+/.source;
const EXTENSION = /(?:[ ,]{0,2}\b(?:ext(?:ension|\.)?|x)[ .:]{0,2}\d{1,6}\b)?/.source;
// 530-555-0134, (530) 555-0134, 530.555.0134, +1 530 555 0134 or +44 20 7946 0958. A number in
// another shape is a phone number only when a label says so.
const PHONE =
	/(?:(?<![\w$#/.-])(?:\+?1[ .-]{0,2})?(?:\([2-9]\d{2}\)[ .-]{0,2}|[2-9]\d{2}[ .-])[2-9]\d{2}[ .-]\d{4}|(?<![\w$])\+(?=(?:[ ().-]{0,3}\d){8})\d{1,3}(?:[ .-]?\(?\d{1,4}\)?){2,5}|\btel:\+?[\d().-]{7,})(?![\w-]|[.,]\d)/
		.source + EXTENSION;
const LABELLED_PHONE = /(?:\d{3}[ .-]\d{4}|1?\d{10})(?![\w-]|[.,]\d)/.source + EXTENSION;

const PHONE_LABEL =
	/\b(?:(?:office|main|work|direct|cell|mobile|home|contact|toll[ -]free)[ ]+)?(?:telephone|phone|cell|mobile|fax|tel|ph)(?:[ ]+(?:number|no\.?))?[ ]?[:.]?|\b(?:call|text)(?:(?:[ ]+or[ ]+|[ ]?\/[ ]?)(?:call|text))?(?:[ ]+us)?[ ]?:?|(?<![\w.])[ptcf][:.]/
		.source;
const LABEL =
	PHONE_LABEL +
	/|\b(?:(?:contact[ ]+)?e-?mails?(?:[ ]+address)?|contact|toll[ -]free)(?:[ ]+us)?[ ]?:?|(?<![\w.])e[:.]/
		.source;
// Runs of spaces are bounded, here and below, so that a long one cannot make the search slow.
const CONTACT = `(?:(?:${LABEL}|\\b(?:at|to)\\b)?\\s{0,4}(?:${EMAIL}|${PHONE})|(?:${PHONE_LABEL})\\s{0,4}${LABELLED_PHONE})`;
const CONTACTS = new RegExp(
	`${KEEP}|(?<lead>\\s{0,4}(?:[,;:|/–—-]\\s{0,4}|\\b(?:or|and)\\s{1,4})?)(?<please>\\bplease\\s{1,4})?` +
		`(?<list>${CONTACT}(?:\\s{0,4}(?:[,;|/–—-]|\\b(?:or|and)\\b)?\\s{0,4}${CONTACT})*)` +
		`(?:(?<tail>[.,;])|(?<next>\\s{1,4}(?:or|and)\\b))?`,
	'giu'
);
const VERB = /\b(?:call|text|e-?mail|contact)(?:[ ]+us)?(?=\s*(?:$|[\w+(]))/iu;
// "to call", "you can email", "by phone": the label is part of the sentence.
const IN_SENTENCE =
	/\b(?:to|by|via|through|can|may|must|should|will|the|a|an|our|your|their|his|her)\s*$/i;
// "award number 720-555-0134" is not a phone number.
const OTHER_NUMBER =
	/\b(?:grant|opportunity|award|contract|permit|reference|case|job|requisition|announcement|solicitation|account)\s*(?:#|no\.?|numbers?)\s*[:#]?\s*$|\bid\s*[:#]?\s*$/i;
// "Applicants can call." no longer says who to call, so the whole sentence goes.
const LOST_OBJECT =
	/\b(?:can|may|might|could|should|must)\s+(?:be\s+)?(?:call|e-?mail|text)(?:ed)?$/i;
// Marks where a sentence that lost its object ends. No listing text holds this character.
const CUT = '\uE000';
// Where a sentence may start: after a line break, a tag or end punctuation and a space, or at a
// bullet. Decimals and web addresses have no space after their dots.
const BOUNDARY = /\n|>|(?=•)|[.!?]["'”’)\]]{0,3}(?=\s)/g;
// The dot of an abbreviation or initial ends a sentence only when an everyday opening word follows.
const ABBREVIATION =
	/(?<![\p{L}.])(?:(?:\p{L}\.)*\p{L}|Ph\.D|Mrs?|Ms|Dr|Prof|Rev|Gov|Sen|Rep|St|Mt|Ft|Ave|Rd|Blvd|Jr|Sr|Inc|Corp|Co|Ltd|Dept|Univ|etc|vs|No|approx|Jan|Feb|Mar|Apr|Aug|Sept?|Oct|Nov|Dec)$/u;
const OPENING_WORD =
	/^\s+["'“‘([]?(?:A|An|All|Any|Applicants?|Applications?|At|Each|Eligible|For|Forms|If|In|Interested|It|On|Only|Our|Please|Proposals|Questions|Resumes|Send|Staff|Submit|The|These|They|This|Those|To|We|You)\s/;
// These lead into an example, so their dot never ends a sentence.
const LEADS_ON = /(?<![\p{L}.])(?:e\.g|i\.e)$/iu;
// The longest sentence that is dropped. The start of a longer one is not searched for.
const LONGEST = 300;

function sentenceStart(text: string): number {
	let start = text.length <= LONGEST ? 0 : undefined;
	BOUNDARY.lastIndex = Math.max(0, text.length - LONGEST);
	for (const match of text.matchAll(BOUNDARY)) {
		const end = match.index + match[0].length;
		if (match[0].startsWith('.')) {
			const word = text.slice(Math.max(0, match.index - 12), match.index);
			if (LEADS_ON.test(word)) continue;
			if (ABBREVIATION.test(word) && !OPENING_WORD.test(text.slice(end, end + 20))) continue;
		}
		start = end;
	}
	// With no start in reach, the whole text stays.
	if (start === undefined) return text.length;
	while (/\s/.test(text.charAt(start))) start++;
	return start;
}

// Drops each marked sentence and keeps the ones before and after it.
function dropCutSentences(text: string): string {
	const parts = text.split(CUT);
	let rest: RegExp | undefined;
	return parts
		.map((part, index) => {
			const kept = rest ? part.replace(rest, '') : part;
			if (index === parts.length - 1) return kept;
			const start = sentenceStart(kept);
			// The dropped sentence's own punctuation goes with it, and its closing quote or bracket.
			rest =
				start === kept.length
					? undefined
					: /["'“‘([]/.test(kept.charAt(start))
						? /^[ \t]*[.!?]?["'”’)\]]{0,3}[ \t]*/
						: /^[ \t]*[.!?]?[ \t]*/;
			return kept.slice(0, start);
		})
		.join('');
}
const CONTACT_LINK =
	/<a\s[^<>]{0,500}?\bhref\s?=\s?["']?\s?(?:mailto|tel|sms):[^<>]{0,500}>([\s\S]{0,500}?)<\/a\s?>/gi;
// An address or number that is all of a formatted run, as in "Email: <b>a@example.org</b>". The
// tags go, so that its label is found beside it.
const WRAPPED = new RegExp(
	`<(a|b|em|i|span|strong|u)(?:\\s[^<>]{0,500})?>(\\s{0,4}(?:${EMAIL}|${PHONE})[.,;]?\\s{0,4})</\\1\\s?>`,
	'giu'
);
// A tag, or else a letter or digit outside one.
const TAG_OR_WORD = /<[^>]*>|[\p{L}\d]/gu;

function hasWords(text: string): boolean {
	for (const [found] of text.matchAll(TAG_OR_WORD)) if (!found.startsWith('<')) return true;
	return false;
}

export function listingText(description: string | null): string | null {
	if (!description) return description;
	const unlinked = description.replace(CONTACT_LINK, '$1');
	// Twice, for one formatted run inside another.
	const source = unlinked.replace(WRAPPED, '$2').replace(WRAPPED, '$2');
	const text = source.replace(CONTACTS, (match, ...rest) => {
		const groups = rest.at(-1) as Record<string, string | undefined>;
		const { lead = '', please = '', list, tail = '', next = '' } = groups;
		if (list === undefined) return match;
		const offset = rest.at(-3) as number;
		const before = source.slice(Math.max(0, offset - 80), offset);
		if (OTHER_NUMBER.test(before + lead)) return match;

		const after = source.slice(offset + match.length).slice(0, 80);
		const goesOn = !tail && (next !== '' || /^\s+\p{Ll}/u.test(after));
		const label = list.match(new RegExp(`^(?:${LABEL})(?=\\s*[\\w+(])`, 'iu'))?.[0].trim() ?? '';
		// A word the sentence needs stays: "call for details", "register by phone".
		const inSentence = !please && /^\s*$/.test(lead) && IN_SENTENCE.test(before);
		const kept = inSentence || (goesOn && VERB.test(label)) ? label.replace(/\s?[:.]$/, '') : '';
		const ends = tail === '.' || (!tail && /^\s*(?:[.!?]|$)/.test(after));
		if (ends && LOST_OBJECT.test((before + (kept && lead + please + kept)).trimEnd()))
			return (kept && lead + please + kept) + CUT + tail + next;
		if (kept) return lead + please + kept + tail + next;

		// Nothing is left of the clause, so the marks that joined it go too. The space or line break
		// before it stays when it began a sentence.
		const space = lead.match(/^\s*/)![0];
		if (space.includes('\n') || !before.trim() || /[.!?(]\s*$/.test(before)) return space.trimEnd();
		const mark = /^\s*[^\s|–—-]/.test(after) && !tail ? lead.match(/[|–—-]/)?.[0] : undefined;
		return (mark ? ' ' + mark : '') + tail + next;
	});
	if (text === source && unlinked === description) return description;
	const tidy = dropCutSentences(text)
		.replace(/[ \t]?\([\s,;|/]{0,8}\)/g, '')
		.replace(/(?<![ \t])[ \t]+$/gm, '')
		.replace(/^[\s,;|]+|(?<![\s,;:|–—-])[\s,;:|–—-]+$/g, '');
	return hasWords(tidy) ? tidy : null;
}
