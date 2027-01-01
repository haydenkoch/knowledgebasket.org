import { flushSync, tick } from 'svelte';
import type { ActionResult } from '@sveltejs/kit';
import { formatDisplayValue } from '$lib/utils/display';
import { stripHtml } from '$lib/utils/format';

/** `name` is the plain name, where the label says more. */
export type Option = { value: string; label: string; name?: string };

export type DirectoryChoice = {
	id: string;
	name: string;
	city?: string | null;
	address?: string | null;
};
/** Organizations or venues as choices. Those that share a name also show their city. */
export function directoryOptions(records: readonly DirectoryChoice[]): Option[] {
	const seen = new Map<string, number>();
	const key = ({ name }: DirectoryChoice) => name.trim().toLowerCase();
	for (const record of records) seen.set(key(record), (seen.get(key(record)) ?? 0) + 1);
	return records.map((record) => ({
		value: record.id,
		label:
			(seen.get(key(record)) ?? 0) > 1
				? `${record.name} (${record.city || 'no city'})`
				: record.name,
		name: record.name
	}));
}

/** Turn a map of stored values and labels into choices. */
export const toOptions = (labels: Record<string, string>): Option[] =>
	Object.entries(labels).map(([value, label]) => ({ value, label }));

/** Something to add or fix before the listing is ready, and the field that holds it. */
export type EditorCheck = {
	field: string;
	label: string;
	/** Nothing entered yet. */
	empty?: true;
	/** Publishing waits for this. */
	needed?: boolean;
};

const fieldFor: [RegExp, string][] = [
	[/title/i, 'title'],
	[/ticket prices/i, 'pricingTiers'],
	[/lowest price/i, 'priceMin'],
	[/highest price/i, 'priceMax'],
	[/lowest amount/i, 'amountMin'],
	[/lowest pay/i, 'compensationMin'],
	[/event page link/i, 'eventUrl'],
	[/sign-up link/i, 'registrationUrl'],
	[/waitlist link/i, 'waitlistUrl'],
	[/join online/i, 'virtualEventUrl'],
	[/opening date/i, 'openDate'],
	[/the funder/i, 'funderName'],
	[/the employer/i, 'employerName'],
	[/tribal affiliation/i, 'tribalAffiliation'],
	[/social link/i, 'socialLinks'],
	[/website link/i, 'website'],
	[/logo link/i, 'logoUrl'],
	[/picture link/i, 'imageUrl'],
	[/resource type/i, 'resourceType'],
	[/end date|ends before it starts/i, 'endDate'],
	[/start date/i, 'startDate'],
	[/funding deadline/i, 'deadline'],
	[/application deadline/i, 'applicationDeadline'],
	[/application status/i, 'applicationStatus'],
	[/application link/i, 'applyUrl'],
	[/resource link/i, 'externalUrl'],
	[/file link/i, 'fileUrl'],
	[/resource content/i, 'body'],
	[/public website/i, 'website']
];
/** The field that a message about a listing is about. */
export const fieldIn = (message: string) =>
	fieldFor.find(([pattern]) => pattern.test(message))?.[1];

/** Keep a stored value choosable when it is not in the list, so saving never clears it. */
export function withCurrent(
	options: readonly Option[],
	current?: string | null,
	key?: string
): Option[] {
	const choices = options.filter((option) => option.value);
	return current && !choices.some((option) => option.value === current)
		? [...choices, { value: current, label: formatDisplayValue(current, { key }) }]
		: choices;
}

/** Why a save was not confirmed, and what to do. What was typed is still on the page. */
export const lostText = (result: Extract<ActionResult, { type: 'error' }>) =>
	result.status === 401 || result.status === 403
		? String(result.error?.message)
		: 'That was not confirmed. Check your connection, then try again.';

/** Why a chosen file cannot be used as a picture. */
export const imageProblem = (file?: File) =>
	file && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
		? 'Choose a JPG, PNG or WebP picture.'
		: file && file.size > 5 * 1024 * 1024
			? 'Choose a picture of 5 MB or less.'
			: '';

export const notPicture = 'This file does not open as a picture. Choose another.';

/** Tell the form that a value changed in code, as typing would. */
export async function notifyForm(input: HTMLInputElement | undefined | null) {
	await tick();
	input?.dispatchEvent(new Event('input', { bubbles: true }));
}

/** After what held the keyboard is gone, puts it on `place` or the page heading instead of losing it. */
export async function keepFocus(place?: () => HTMLElement | null | undefined) {
	await tick();
	// A closing menu or question gives the keyboard back a moment later.
	await new Promise((done) => setTimeout(done, 250));
	if (document.activeElement && document.activeElement !== document.body) return;
	place?.()?.focus({ preventScroll: true });
	if (document.activeElement !== document.body) return;
	const heading = document.querySelector<HTMLElement>('#admin-main h1');
	if (heading) heading.tabIndex = -1;
	heading?.focus({ preventScroll: true });
}

export type EditorField = { label: string; value: string; text: string };

const unlisted = new Set(['loadedStatus', 'loadedUpdatedAt', 'loadedSettings']);

/** Every named field with its label and the words a person would read in it. */
export function readFields(
	form: HTMLFormElement,
	/** Read what is stored, without words typed before the page finished loading. */
	stored = false
): Map<string, EditorField> {
	const fields = new Map<string, EditorField>();
	for (const [name, entry] of new FormData(form)) {
		if (unlisted.has(name)) continue;
		if (entry instanceof File && !entry.size) continue;
		const control = form.querySelector<HTMLElement>(`[name="${name}"]`);
		if (control?.dataset.unlisted !== undefined) continue;
		const typing = stored ? control?.dataset.stored : control?.dataset.typing;
		const value = typing ?? (typeof entry === 'string' ? entry : `${entry.name} ${entry.size}`);
		const text =
			typing ??
			control?.dataset.text ??
			(typeof entry === 'string'
				? control?.closest('[data-switch]')
					? 'On'
					: stripHtml(entry).trim()
				: entry.name);
		// Ticked boxes share one name, so together they are one answer.
		const earlier = fields.get(name);
		fields.set(name, {
			label: control?.closest<HTMLElement>('[data-label]')?.dataset.label ?? name,
			value: earlier ? `${earlier.value}\n${value}` : value,
			text: earlier ? `${earlier.text}, ${text}` : text
		});
	}
	return fields;
}

export type EditorChange = { name: string; label: string; before: string; after: string };

export function changedFields(
	before: Map<string, EditorField>,
	after: Map<string, EditorField>
): EditorChange[] {
	return [...new Set([...before.keys(), ...after.keys()])].flatMap((name) => {
		const old = before.get(name);
		const now = after.get(name);
		// Browsers send text areas with their own line endings.
		if ((old?.value ?? '').replaceAll('\r\n', '\n') === (now?.value ?? '').replaceAll('\r\n', '\n'))
			return [];
		return [{ name, label: (now ?? old)!.label, before: old?.text ?? '', after: now?.text ?? '' }];
	});
}

/** What a folded section holds, in a few words: "Free", "Capacity 50", "3 added". */
export function sectionHint(title: string, fields: EditorField[]): string | undefined {
	const filled = fields.filter((field) => field.text.trim());
	const words = filled.map(({ label, text }) =>
		label === title && text.includes('\n')
			? String(text.trim().split(/\n+/).length)
			: text === 'On'
				? label
				: /^[\d.]+$/.test(text)
					? `${label} ${text}`
					: text.length <= 20 || label === title
						? text
						: label
	);
	const all = words.join(', ');
	return all.length <= 20 ? all || undefined : `${filled.length} added`;
}

/** Something opened over the page takes the keys first. */
export const overlayOpen = () =>
	!!document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]');

/** A date or link is only read once its box is left, so a save by keyboard reads it first. */
export function readTyping(form: HTMLFormElement | null | undefined) {
	const box = document.activeElement;
	if (
		box instanceof HTMLInputElement &&
		box.form === form &&
		!['checkbox', 'radio', 'file'].includes(box.type)
	)
		flushSync(() => box.dispatchEvent(new Event('change', { bubbles: true })));
}

/** Finish a web address typed the way a flyer prints it: "tribe.org/powwow". */
export function webAddress(text: string): string {
	const typed = text.trim();
	return /^[\w-]+(\.[\w-]+)*\.[a-z]{2,}([/?#:]\S*)?$/i.test(typed) ? 'https://' + typed : typed;
}

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (mark) => `&#${mark.charCodeAt(0)};`);

/**
 * Pasted Word, Google Docs or email text with only the paragraphs, headings, lists, links, bold
 * and italics kept. Built up from text, so nothing else in the source can come along.
 */
export function cleanPaste(html: string): string {
	type Marks = {
		bold?: boolean;
		italic?: boolean;
		href?: string;
		/** How many lists this is inside. */
		depth?: number;
		/** Inside a table row, which stays one line. */
		row?: boolean;
	};
	const blocks: { tag: string; html: string; depth: number }[] = [];
	let line = '';
	const trimmed = () => line.replace(/^(\s|<br>)+|(\s|<br>)+$/g, '');
	const flush = (tag: string, depth = 1) => {
		const text = trimmed();
		// Kept only with something to read outside its tags. Text and addresses are escaped, so
		// every ">" here closes a tag.
		if (/(^|>)\s*[^\s<]/.test(text)) blocks.push({ tag, html: text, depth });
		line = '';
	};
	const isBlock =
		/^(P|DIV|H[1-6]|LI|UL|OL|TABLE|TBODY|THEAD|TR|TD|TH|BLOCKQUOTE|SECTION|ARTICLE|HEADER|FOOTER|HR|PRE|DL|DT|DD)$/;
	function read(node: Node, marks: Marks, tag: string) {
		if (node.nodeType === Node.TEXT_NODE) {
			const text = escapeHtml((node.textContent ?? '').replace(/\s+/g, ' '));
			if (!text.trim()) return void (line += line && text);
			let wrapped = marks.italic ? `<em>${text}</em>` : text;
			if (marks.bold) wrapped = `<strong>${wrapped}</strong>`;
			line += marks.href ? `<a href="${escapeHtml(marks.href)}">${wrapped}</a>` : wrapped;
			return;
		}
		if (!(node instanceof HTMLElement)) return;
		const name = node.tagName;
		const style = node.getAttribute('style') ?? '';
		// Word prints its own bullet or number inside a span with this mark.
		if (/^(STYLE|SCRIPT|TITLE|NOSCRIPT|TEMPLATE)$/.test(name) || /mso-list:\s*ignore/i.test(style))
			return;
		if (name === 'BR') return void (line += '<br>');
		const next = { ...marks };
		if (/^(B|STRONG)$/.test(name)) next.bold = true;
		if (/^(I|EM)$/.test(name)) next.italic = true;
		// Google Docs wraps everything in a bold tag that says it is not bold.
		const weight = /font-weight:\s*(\w+)/i.exec(style)?.[1];
		if (weight) next.bold = weight === 'bold' || Number(weight) >= 600;
		if (/font-style:\s*italic/i.test(style)) next.italic = true;
		const href = name === 'A' ? (node.getAttribute('href') ?? '').trim() : '';
		if (/^(https?:|mailto:|tel:)/i.test(href)) next.href = href;
		if (marks.row && isBlock.test(name) && line) line += ' ';
		if (marks.row || !isBlock.test(name))
			return node.childNodes.forEach((child) => read(child, next, tag));

		flush(tag, marks.depth);
		if (
			node instanceof HTMLTableRowElement &&
			node.cells.length > 1 &&
			!node.querySelector('table,ul,ol,h1,h2,h3')
		) {
			const cells = [...node.cells].map((cell) => {
				line = '';
				read(cell, { ...next, row: true }, tag);
				return trimmed();
			});
			line = cells.filter(Boolean).join(' · ');
			return flush(tag, marks.depth);
		}
		if (/^[UO]L$/.test(name)) next.depth = (marks.depth ?? 0) + 1;
		let own = tag;
		if (/^H[1-6]$/.test(name)) {
			own = name < 'H3' ? 'h2' : 'h3';
			next.bold = false;
		} else if (name === 'LI') own = node.parentElement?.tagName === 'OL' ? 'ol' : 'ul';
		else if (/mso-list:/i.test(style)) {
			const mark = node.querySelector('[style*="gnore"]')?.textContent?.trim() ?? '';
			own = /^\(?\w{1,4}[.)]/.test(mark) ? 'ol' : 'ul';
			next.depth = Number(/\blevel(\d)/i.exec(style)?.[1] ?? 1);
		}
		node.childNodes.forEach((child) => read(child, next, own));
		flush(own, next.depth);
	}
	read(new DOMParser().parseFromString(html, 'text/html').body, {}, 'p');
	// A few words from the middle of a line stay in the line they are pasted into.
	if (blocks.length === 1 && blocks[0].tag === 'p') return blocks[0].html;
	/** The lists still open, outermost first. Each has an open item. */
	const lists: { tag: string; depth: number }[] = [];
	let out = '';
	const close = (depth: number) => {
		while (lists.length && lists.at(-1)!.depth > depth) out += `</li></${lists.pop()!.tag}>`;
	};
	for (const { tag, html, depth } of blocks) {
		if (tag !== 'ul' && tag !== 'ol') {
			close(0);
			out += `<${tag}>${html}</${tag}>`;
			continue;
		}
		close(depth);
		if (lists.at(-1)?.depth === depth && lists.at(-1)!.tag !== tag) close(depth - 1);
		if (lists.at(-1)?.depth === depth) out += '</li>';
		else {
			lists.push({ tag, depth });
			out += `<${tag}>`;
		}
		out += `<li>${html}`;
	}
	close(0);
	return out;
}

/** Plain text with its blank lines as paragraphs. */
export function textToHtml(text: string): string {
	return text
		.replaceAll('\r', '')
		.trim()
		.split(/\n\s*\n/)
		.map((part) => `<p>${escapeHtml(part).replaceAll('\n', '<br>')}</p>`)
		.join('');
}

export function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value.trim() : '';
}

/** Checks for the fields that are still empty. */
export function missing(
	formData: FormData,
	fields: readonly (readonly [field: string, label: string])[],
	/** The ones publishing waits for. */
	needed: readonly string[] = []
): EditorCheck[] {
	return fields
		.filter(([field]) => !stripHtml(getFormValue(formData, field)).trim())
		.map(([field, label]) => ({
			field,
			label,
			empty: true,
			needed: needed.includes(field)
		}));
}

export function editorAction(status: string | null, next: string) {
	if (next === 'published') return status === 'published' ? 'Update live listing' : 'Publish';
	if (status === 'published') return 'Unpublish and save';
	if (next === 'draft') return 'Save draft';
	if (next === 'pending') return status === 'pending' ? 'Save corrections' : 'Send to review';
	return 'Save changes';
}

const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const pad = (part: number) => String(part).padStart(2, '0');

/**
 * Read "Dec 3, 2026", "Thursday, December 3", "12/3/26" or "2026-12-03" as "2026-12-03".
 * Without a year it is the closest one, so "Jan 5" typed in December is next January.
 */
export function parseTypedDate(text: string, today = new Date()): string | null {
	const typed = text
		.trim()
		.toLowerCase()
		.replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+/, '');
	const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(typed);
	const slashes = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?$/.exec(typed);
	const monthFirst = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/.exec(typed);
	const dayFirst = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\.?(?:,?\s+(\d{4}))?$/.exec(typed);
	let year: number, month: number, day: number;
	const yearOf = (part?: string) => {
		const given = Number(part ?? today.getFullYear());
		return given < 100 ? 2000 + given : given;
	};
	if (iso) [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
	else if (slashes)
		[year, month, day] = [yearOf(slashes[3]), Number(slashes[1]), Number(slashes[2])];
	else if (monthFirst)
		[year, month, day] = [
			yearOf(monthFirst[3]),
			months.indexOf(monthFirst[1].slice(0, 3)) + 1,
			Number(monthFirst[2])
		];
	else if (dayFirst)
		[year, month, day] = [
			yearOf(dayFirst[3]),
			months.indexOf(dayFirst[2].slice(0, 3)) + 1,
			Number(dayFirst[1])
		];
	else return null;
	const given = iso || slashes?.[3] || monthFirst?.[3] || dayFirst?.[3];
	if (!given && today.getMonth() + 1 - month > 6) year += 1;
	const date = new Date(Date.UTC(year, month - 1, day));
	return month && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
		? `${year}-${pad(month)}-${pad(day)}`
		: null;
}

/** Read "10", "10am", "2:30 pm", "noon" or "14:30" as "14:30". */
export function parseTypedTime(text: string): string | null {
	if (/^\s*noon\s*$/i.test(text)) return '12:00';
	const match = /^(\d{1,2})(?::?(\d{2}))?\s*(?:([ap])\.?(?:m\.?)?)?$/.exec(
		text.trim().toLowerCase()
	);
	if (!match) return null;
	let hour = Number(match[1]);
	const minute = Number(match[2] ?? 0);
	if (match[3]) {
		if (hour < 1 || hour > 12) return null;
		hour = (hour % 12) + (match[3] === 'p' ? 12 : 0);
	}
	return hour < 24 && minute < 60 ? `${pad(hour)}:${pad(minute)}` : null;
}

/** "2026-12-03" as "Dec 3, 2026". */
export function typedDate(value: string): string {
	const date = new Date(value + 'T00:00:00Z');
	return Number.isNaN(date.getTime())
		? value
		: date.toLocaleDateString('en-US', {
				timeZone: 'UTC',
				month: 'short',
				day: 'numeric',
				year: 'numeric'
			});
}

/** "14:30" as "2:30 PM". */
export function typedTime(value: string): string {
	const [hour, minute] = value.split(':').map(Number);
	return Number.isNaN(hour + minute)
		? value
		: `${hour % 12 || 12}:${pad(minute)} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** A page or file behind a list's "…" menu. */
/** `download` marks a link that saves a file; without it the router reads the address as a page. */
export type ToolLink = { href: string; label: string; download?: true };
