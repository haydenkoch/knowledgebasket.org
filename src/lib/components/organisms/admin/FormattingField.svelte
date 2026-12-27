<script lang="ts">
	import { tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import Bold from '@lucide/svelte/icons/bold';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Italic from '@lucide/svelte/icons/italic';
	import List from '@lucide/svelte/icons/list';
	import ListOrdered from '@lucide/svelte/icons/list-ordered';
	import Link2 from '@lucide/svelte/icons/link-2';
	import Undo2 from '@lucide/svelte/icons/undo-2';
	import Redo2 from '@lucide/svelte/icons/redo-2';
	import RemoveFormatting from '@lucide/svelte/icons/remove-formatting';
	import { cleanPaste, textToHtml, webAddress } from './editor-support';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';

	let {
		value = $bindable(),
		name,
		placeholder,
		minHeight,
		quiet = false
	}: {
		value: string;
		name: string;
		placeholder: string;
		minHeight: string;
		quiet?: boolean;
	} = $props();
	let surface: HTMLDivElement;
	let linkInput = $state<HTMLInputElement>();
	let selected: Range | null = null;
	let linking = $state(false);
	let invalid = $state(false);
	let href = $state('');
	let linked = $state(false);
	let pressed = $state<string[]>([]);
	let block = $state('p');
	const styles: Record<string, string> = { p: 'Text', h2: 'Heading', h3: 'Subheading' };
	/** The style picked from the menu, applied once the menu has given the keyboard back. */
	let picked = '';
	const commands = [
		['bold', 'Bold', Bold],
		['italic', 'Italic', Italic],
		['insertUnorderedList', 'Bullet list', List],
		['insertOrderedList', 'Numbered list', ListOrdered],
		['createLink', 'Link', Link2],
		['removeFormat', 'Clear formatting', RemoveFormatting],
		['undo', 'Undo', Undo2],
		['redo', 'Redo', Redo2]
	] as const;
	/** The toolbar is one stop for Tab; the arrow keys move along it. */
	let tool = $state(0);
	function moveTool(event: KeyboardEvent & { currentTarget: HTMLElement }) {
		const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
		if (!step) return;
		event.preventDefault();
		const buttons = event.currentTarget.parentElement!.querySelectorAll('button');
		buttons[(tool + step + buttons.length) % buttons.length].focus();
	}
	const label = $derived(name.replace(/([A-Z])/g, ' $1').toLowerCase());
	function selectionChanged() {
		const selection = window.getSelection();
		if (
			!selection?.rangeCount ||
			!surface?.contains(selection.anchorNode) ||
			!surface.contains(selection.focusNode)
		)
			return;
		selected = selection.getRangeAt(0).cloneRange();
		const tag = String(document.queryCommandValue('formatBlock')).toLowerCase();
		block = ['h2', 'h3'].includes(tag) ? tag : 'p';
		// The browser calls every heading bold; nobody pressed Bold for it.
		pressed = commands
			.slice(0, 4)
			.map(([key]) => key)
			.filter((key) => document.queryCommandState(key) && (key !== 'bold' || block === 'p'));
	}
	function restore() {
		surface.focus();
		if (selected && surface.contains(selected.commonAncestorContainer)) {
			const selection = window.getSelection();
			selection?.removeAllRanges();
			selection?.addRange(selected);
		}
	}
	// Keep a new heading or list in the editor while its first line is still empty.
	let emptyBlock = $state('');
	function sync() {
		value =
			surface.textContent?.trim() || surface.querySelector('img,hr,table') ? surface.innerHTML : '';
		emptyBlock = !value && surface.querySelector('h2,h3,li') ? surface.innerHTML : '';
		selectionChanged();
	}
	function format(command: string, argument?: string) {
		restore();
		// Native editing keeps keyboard, toolbar and paste changes in one undo history.
		document.execCommand(command, false, argument);
		sync();
	}
	function handleKey(event: KeyboardEvent) {
		if (event.isComposing) return;
		// Let the browser bold the selection without toggling the workspace sidebar.
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'b')
			event.stopPropagation();
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
			event.preventDefault();
			event.stopPropagation();
			void openLink();
			return;
		}
		// Text typed straight into an empty editor becomes a paragraph like the ones after it.
		if (event.key === 'Enter' && !document.queryCommandValue('formatBlock')) {
			const styles = unstyled();
			document.execCommand('formatBlock', false, 'p');
			turnOff(styles);
		}
		if (event.key !== ' ' || event.altKey || event.ctrlKey || event.metaKey) return;
		const selection = window.getSelection();
		const node = selection?.anchorNode;
		if (!selection?.isCollapsed || !node || node.nodeType !== Node.TEXT_NODE) return;
		// The start of a line may already be bold or italic.
		let start: Node = node;
		while (!start.previousSibling && start.parentElement?.matches('b,strong,i,em'))
			start = start.parentElement;
		if (
			start.previousSibling ||
			!start.parentElement ||
			(start.parentElement !== surface && !start.parentElement.matches('p,div'))
		)
			return;
		const marker = node.textContent?.slice(0, selection.anchorOffset);
		if (marker !== '##' && marker !== '###' && marker !== '-' && marker !== '*' && marker !== '1.')
			return;
		event.preventDefault();
		selection.setBaseAndExtent(node, 0, node, selection.anchorOffset);
		document.execCommand('delete');
		if (marker.startsWith('#'))
			document.execCommand('formatBlock', false, marker === '##' ? 'h2' : 'h3');
		else document.execCommand(marker === '1.' ? 'insertOrderedList' : 'insertUnorderedList');
		sync();
	}
	/** Bold and italic that are off stay off on the next line. */
	const unstyled = () => ['bold', 'italic'].filter((style) => !document.queryCommandState(style));
	function turnOff(styles: string[]) {
		for (const style of styles) if (document.queryCommandState(style)) document.execCommand(style);
	}
	let plain: string[] = [];
	function beforeLine(event: InputEvent) {
		if (event.inputType === 'insertParagraph') plain = unstyled();
	}
	function afterLine(event: Event) {
		if ((event as InputEvent).inputType === 'insertParagraph') turnOff(plain);
	}
	function paste(event: ClipboardEvent) {
		event.preventDefault();
		const text = event.clipboardData?.getData('text/plain') ?? '';
		const source = event.clipboardData?.getData('text/html') ?? '';
		const html = cleanPaste(source);
		if (
			/<img\b/i.test(source) ||
			(!text && [...(event.clipboardData?.files ?? [])].some(({ type }) => /^image/.test(type)))
		)
			toast.info('Pictures were left out. Only text can be pasted here.');
		const url = /^\s*https?:\/\/\S+\s*$/.test(text) && text.trim();
		// An address pasted over words links them.
		if (url && !window.getSelection()?.isCollapsed) document.execCommand('createLink', false, url);
		else if (html || text.includes('\n'))
			document.execCommand('insertHTML', false, html || textToHtml(text));
		else document.execCommand('insertText', false, text);
		sync();
	}
	async function openLink() {
		restore();
		selectionChanged();
		const node = selected?.startContainer;
		const anchor = (node instanceof Element ? node : node?.parentElement)?.closest('a');
		href = anchor?.getAttribute('href') ?? '';
		linked = Boolean(anchor);
		if (anchor) {
			// Change or remove the whole link, wherever the cursor is in it.
			selected = document.createRange();
			selected.selectNodeContents(anchor);
		}
		invalid = false;
		linking = true;
		await tick();
		linkInput?.focus();
	}
	function applyLink() {
		const url = /^[^\s@:/]+@[^\s@:/]+$/.test(href.trim())
			? 'mailto:' + href.trim()
			: webAddress(href);
		try {
			if (!['http:', 'https:', 'mailto:', 'tel:'].includes(new URL(url).protocol)) throw Error();
		} catch {
			invalid = true;
			linkInput?.focus();
			return;
		}
		linking = false;
		if (!selected || selected.collapsed) {
			restore();
			document.execCommand('insertText', false, url);
			const selection = window.getSelection();
			if (
				selection?.anchorNode?.nodeType === Node.TEXT_NODE &&
				selection.anchorOffset >= url.length
			) {
				const end = selection.anchorOffset;
				selection.setBaseAndExtent(
					selection.anchorNode,
					end - url.length,
					selection.anchorNode,
					end
				);
				selectionChanged();
			}
		}
		format('createLink', url);
	}
</script>

<svelte:document onselectionchange={selectionChanged} />
<div class="group/writing flex min-w-0 flex-col">
	<div
		bind:this={surface}
		id="{name}-text"
		role="textbox"
		tabindex="0"
		aria-label={label}
		aria-multiline="true"
		contenteditable="true"
		data-placeholder={placeholder}
		style:min-height={minHeight}
		onkeydown={handleKey}
		onbeforeinput={beforeLine}
		oninput={afterLine}
		class="copy py-1 text-base leading-relaxed wrap-anywhere whitespace-pre-wrap outline-none sm:text-[1.0625rem]"
		bind:innerHTML={() => value || emptyBlock, sync}
		onfocus={() => document.execCommand('defaultParagraphSeparator', false, 'p')}
		onpaste={paste}
		ondrop={(e) => e.preventDefault()}
	></div>
	<div
		role="toolbar"
		aria-label="Format {label}"
		class="z-[5] flex flex-wrap items-center bg-background py-1 sm:gap-0.5 {quiet
			? 'opacity-0 transition-opacity group-focus-within/writing:opacity-100 hover:opacity-100 has-data-[state=open]:opacity-100 motion-reduce:transition-none sm:-order-2 sm:-mt-9 sm:justify-end'
			: 'sticky top-[8.1rem] -order-2 mb-2 border-b border-border sm:top-[6.1rem] lg:top-[var(--format-top,6.1rem)]'}"
	>
		<DropdownMenu.Root>
			<DropdownMenu.Trigger
				tabindex={tool ? -1 : 0}
				onfocus={() => (tool = 0)}
				onkeydown={moveTool}
				aria-label="Text style, {styles[block]}"
				title="Type ## or ### and a space for a heading, or - or 1. and a space for a list"
				class="flex h-8 w-[6.75rem] shrink-0 items-center justify-between rounded px-2 text-sm hover:bg-muted sm:h-7"
				>{styles[block]}<ChevronDown
					aria-hidden="true"
					class="size-3.5 text-[var(--mid)]"
				/></DropdownMenu.Trigger
			>
			<DropdownMenu.Content
				align="start"
				class="w-40"
				onCloseAutoFocus={(event) => {
					if (!picked) return;
					event.preventDefault();
					format('formatBlock', picked);
					picked = '';
				}}
			>
				<DropdownMenu.RadioGroup value={block} onValueChange={(style) => (picked = style)}>
					{#each Object.entries(styles) as [style, words] (style)}
						<DropdownMenu.RadioItem value={style}>{words}</DropdownMenu.RadioItem>
					{/each}
				</DropdownMenu.RadioGroup>
			</DropdownMenu.Content>
		</DropdownMenu.Root>
		{#each commands as [command, title, Icon], i}
			<button
				type="button"
				tabindex={i + 1 === tool ? 0 : -1}
				onfocus={() => (tool = i + 1)}
				onkeydown={moveTool}
				aria-label={title}
				{title}
				aria-pressed={i < 4 ? pressed.includes(command) : undefined}
				class="grid size-8 shrink-0 place-items-center rounded hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground sm:size-7 {command ===
				'undo'
					? 'sm:ml-auto'
					: ''}"
				onmousedown={(e) => e.preventDefault()}
				onclick={() => (command === 'createLink' ? openLink() : format(command))}
			>
				<Icon class="size-4" /></button
			>
		{/each}
	</div>
	{#if linking}
		<div class="-order-1 mb-2 flex flex-wrap items-center gap-1 border-b pb-2">
			<input
				bind:this={linkInput}
				aria-label="Link address"
				placeholder="Web or email address"
				class="h-8 min-w-0 flex-1 rounded border px-2 text-sm"
				bind:value={href}
				onkeydown={(e) => {
					if (e.key === 'Enter') {
						e.preventDefault();
						applyLink();
					}
					if (e.key === 'Escape') {
						e.stopPropagation();
						e.preventDefault();
						linking = false;
						restore();
					}
				}}
			/>
			<Button type="button" size="sm" onclick={applyLink}>Apply</Button>
			{#if linked}<Button
					type="button"
					size="sm"
					variant="ghost"
					onclick={() => {
						linking = false;
						format('unlink');
					}}>Remove link</Button
				>{/if}
			<Button
				type="button"
				size="sm"
				variant="ghost"
				onclick={() => {
					linking = false;
					restore();
				}}>Cancel</Button
			>
			{#if invalid}<p role="alert" class="w-full text-sm text-destructive">
					Type a web or email address, such as tribe.org.
				</p>{/if}
		</div>
	{/if}
</div>

<style>
	.copy:empty::before {
		content: attr(data-placeholder);
		color: var(--mid);
		pointer-events: none;
	}
	.copy :global(ul) {
		list-style: disc;
		padding-left: 1.4rem;
	}
	.copy :global(ol) {
		list-style: decimal;
		padding-left: 1.4rem;
	}
	.copy :global(h2) {
		font-size: 1.25rem;
		font-weight: 700;
	}
	.copy :global(h3) {
		font-size: 1.05rem;
		font-weight: 700;
	}
	.copy :global(a) {
		color: var(--color-lakebed-800);
		/* From 600 up the browser takes a link for bold text, and lights the Bold button. */
		font-weight: 500;
	}
	.copy :global(:is(b, strong, h2, h3) a) {
		font-weight: inherit;
	}
	.copy :global(h2),
	.copy :global(h3) {
		margin: 1.2em 0 0.4em;
	}
	.copy :global(p + p),
	.copy :global(:is(ul, ol) + p),
	.copy :global(p + :is(ul, ol)) {
		margin-top: 0.5rem;
	}
	.copy :global(:is(td, th)) {
		border: 1px solid var(--rule);
		padding: 0.25rem 0.5rem;
		text-align: left;
		vertical-align: top;
	}
	.copy > :global(:is(h2, h3):first-child) {
		margin-top: 0;
	}
</style>
