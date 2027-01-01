// Search text is compared folded: accents drop to their letter, and apostrophes, the ʻokina and
// hyphens disappear. In titles other punctuation separates words. The same table folds the query.
export const PLAIN = 'aaaaaaaccceeeeeeiiiiinnoooooouuuuuyysz';
export const ACCENTED = 'àáâãäåāçćčèéêëēėìíîïīñńòóôõöōùúûüūýÿšž';
const SEPARATORS = '()[]{}/\\,.;:"<>&!?–—\n\r\t\u00a0';
export const MARKS = "'’‘ʻʼ`-";
const DROPPED = MARKS + '\u2010\u2011\u0300\u0301\u0302\u0303\u0304\u0308';
export const FOLD_FROM = ACCENTED + ACCENTED.toUpperCase() + SEPARATORS + DROPPED;
export const FOLD_TO = PLAIN + PLAIN + ' '.repeat(SEPARATORS.length);

export const foldText = (value: string) =>
	[...value.toLowerCase()]
		.map((char) => {
			const at = FOLD_FROM.indexOf(char);
			return at < 0 ? char : (FOLD_TO[at] ?? '');
		})
		.join('');

/** The folded words of what someone typed. */
export const typedWords = (typed: string) => foldText(typed).split(/\s+/).filter(Boolean);

/** Whether a text holds every word that was typed, in any order. */
export function hasWords(text: string, typed: string): boolean {
	const folded = foldText(text);
	return typedWords(typed).every((word) => folded.includes(word));
}
