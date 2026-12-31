<script lang="ts">
	import { onMount, tick, type Snippet } from 'svelte';
	import { invalidateAll, pushState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Check from '@lucide/svelte/icons/check';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { Button } from '$lib/components/ui/button/index.js';
	import { timeAgo } from '$lib/admin/labels';
	import type { ReviewEntry } from '$lib/admin/review';
	import ListingImage from './ListingImage.svelte';

	/** Things waiting for a decision: the list on the left, the chosen one on the right. */
	let {
		groups,
		name,
		offset = 0,
		busy = false,
		selected = $bindable(''),
		open = $bindable(false),
		picked = $bindable(),
		header,
		before,
		footer,
		empty,
		preview
	}: {
		groups: {
			key: string;
			/** Leave out when there is only one kind. */
			title?: string;
			count: number;
			/** Where the rest is, when only some are here. */
			href?: string;
			items: ReviewEntry[];
		}[];
		/** The list's name, for the way back to it on a phone. */
		name: string;
		/** How many items of the first group the pages before this one hold. */
		offset?: number;
		busy?: boolean;
		selected?: string;
		/** On a phone, whether the chosen item covers the list. */
		open?: boolean;
		/** Ids ticked for a group action. Rows choose instead of open while this is set. */
		picked?: string[];
		header: Snippet;
		before?: Snippet;
		footer?: Snippet;
		empty: Snippet;
		preview: Snippet<[ReviewEntry]>;
	} = $props();

	let ready = $state(false);
	let place = 0;
	let pushed = false;
	onMount(() => {
		ready = true;
		// SvelteKit leaves page.state empty after a reload, though the entry to go back from is there.
		if (history.state?.['sveltekit:states']?.reviewing) pushed = true;
	});
	let root: HTMLElement;
	let list = $state<HTMLElement>();
	const listPage = $derived(page.url.searchParams.get('page'));
	$effect(() => {
		void listPage;
		// The next page starts at its first item, not where the last one was scrolled to.
		list?.scrollTo(0, 0);
	});
	const rows = $derived(groups.flatMap((group) => group.items));
	// Claims are decided on the organization page, so their rows are links.
	const entries = $derived(rows.filter((entry) => entry.kind !== 'claims'));
	const item = $derived(entries.find((entry) => entry.id === selected) ?? entries[0]);
	const position = $derived(item ? entries.indexOf(item) : -1);

	const row = (id?: string) =>
		root.querySelector<HTMLElement>(id ? `[data-entry="${id}"]` : '[data-entry][aria-current]');

	/** Whether the preview is next to the list, so a click can leave the arrow keys in the list. */
	const beside = () => !!root.querySelector<HTMLElement>('[data-review]')?.offsetParent;

	async function show(entry: ReviewEntry | undefined, focus: 'row' | 'title') {
		if (!entry || busy) return;
		const changed = entry.id !== item?.id;
		selected = entry.id;
		if (focus === 'title' && !open) {
			// On a phone the item covers the list, so the phone's own Back returns to it.
			if (!beside()) {
				place = scrollY;
				pushState('', { reviewing: true });
				pushed = true;
			}
			open = true;
		}
		await tick();
		row()?.scrollIntoView({ block: 'nearest' });
		const title = root.querySelector<HTMLElement>('#review-title');
		if (changed || focus === 'title') title?.closest('[data-review]')?.scrollTo(0, 0);
		if (focus === 'row') return row()?.focus({ preventScroll: true });
		title?.focus({ preventScroll: true });
		if (!row()?.offsetParent) scrollTo(0, 0);
	}
	$effect(() => {
		// Reloading the list clears this state, so it only says that the entry is there.
		if (page.state.reviewing) pushed = true;
	});
	function popped() {
		if (pushed && open) void uncover();
		pushed = false;
	}
	async function uncover() {
		open = false;
		await tick();
		scrollTo(0, place);
		row()?.focus({ preventScroll: true });
		row()?.scrollIntoView({ block: 'nearest' });
	}
	const back = () => (pushed ? history.back() : void uncover());
	/** After a decision: load what is left and show the item that took this one's place. */
	export async function settle() {
		const [index, id] = [position, item?.id];
		await invalidateAll();
		// Something put on hold stays in the list, so go on to the one after it.
		const next = entries[index]?.id === id ? index + 1 : index;
		selected = entries[Math.min(next, entries.length - 1)]?.id ?? '';
		if (!selected) {
			open = false;
			if (pushed) history.back();
		}
		await tick();
		const heading = root.querySelector<HTMLElement>(selected ? '#review-title' : 'h1');
		if (heading) heading.tabIndex = -1;
		heading?.focus({ preventScroll: true });
		root.querySelector('[data-review]')?.scrollTo(0, 0);
		if (open && !row()?.offsetParent) scrollTo(0, 0);
	}
	function keys(event: KeyboardEvent) {
		const target = event.target;
		if (
			event.key === 'Escape' &&
			picked &&
			!busy &&
			!event.defaultPrevented &&
			!document.querySelector('[role$="dialog"],[role="menu"],[role="listbox"]')
		) {
			event.preventDefault();
			picked = undefined;
			return;
		}
		if (
			busy ||
			picked ||
			event.defaultPrevented ||
			event.metaKey ||
			event.altKey ||
			event.ctrlKey ||
			event.shiftKey ||
			!(target instanceof HTMLElement) ||
			target.closest('input, select, textarea, [contenteditable], [role^="menu"], [role$="dialog"]')
		)
			return;
		const inList = target.closest('[data-entry]');
		if (event.key === 'Escape' && open && target.closest('[data-review]')) {
			event.preventDefault();
			return void back();
		}
		const down = event.key === 'j' || (inList && event.key === 'ArrowDown');
		const up = event.key === 'k' || (inList && event.key === 'ArrowUp');
		if (!down && !up) return;
		event.preventDefault();
		// In the list, move from the row the keyboard is on, which can differ from the open one.
		const on = inList
			? entries.findIndex(({ id }) => id === inList.getAttribute('data-entry'))
			: position;
		void show(entries[on + (down ? 1 : -1)], inList ? 'row' : 'title');
	}
	function choose(event: MouseEvent, entry: ReviewEntry) {
		if (picked) {
			picked = picked.includes(entry.id)
				? picked.filter((id) => id !== entry.id)
				: [...picked, entry.id];
			// The preview follows, so what is being ticked can be read.
			selected = entry.id;
			root.querySelector('[data-review]')?.scrollTo(0, 0);
			return;
		}
		void show(entry, event.detail > 0 && beside() ? 'row' : 'title');
	}
</script>

<svelte:window onkeydown={keys} onpopstate={popped} />

{#snippet content(entry: ReviewEntry)}
	{@const gap = ' '}
	<ListingImage
		item={entry}
		kind={entry.kind === 'claims' ? undefined : (entry.coil ?? 'sources')}
		fallback={entry.title}
	/>
	<span class="min-w-0 flex-1">
		<span class="flex items-baseline gap-3">
			<span class="truncate text-sm font-medium text-[var(--dark)]" title={entry.title}
				>{entry.title}</span
			>
			<span class="ml-auto shrink-0 text-xs text-[var(--mid)] tabular-nums"
				>{timeAgo(entry.at)}</span
			>
		</span>
		<span class="block truncate text-[0.8125rem] leading-5 text-[var(--mid)]">
			{#if entry.issue}<span class="mr-2 text-[var(--color-ember-800)]">{entry.issue}{gap}</span
				>{:else if entry.note}<span class="mr-2 text-[var(--dark)]"
					><span
						aria-hidden="true"
						class="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--color-flicker-600)] align-middle"
					></span>{entry.note}{gap}</span
				>{/if}{#each entry.details as detail, i (i)}<span class:ml-2={i > 0}
					>{i ? ' ' : ''}{detail}</span
				>{/each}
		</span>
	</span>
{/snippet}

<div
	bind:this={root}
	class="flex flex-col gap-2 pt-0 text-[var(--dark)] lg:-mb-6 lg:h-[calc(100dvh-3rem-1px)] lg:min-h-[30rem] {open &&
	item
		? '-mb-6'
		: ''}"
>
	<div class="contents" class:max-lg:hidden={open && !!item}>{@render header()}</div>
	{#if rows.length || before}
		<div
			class="grid min-h-0 flex-1 border-border max-lg:grid-cols-1 lg:mt-1 lg:grid-cols-[min(25rem,56%)_minmax(0,1fr)] lg:border-t"
		>
			<div
				bind:this={list}
				class:max-lg:hidden={open && !!item}
				class="-mx-2 min-w-0 lg:mr-0 lg:overflow-y-auto lg:overscroll-contain lg:border-r lg:border-border lg:px-2 lg:pb-4 {entries.length
					? ''
					: 'lg:col-span-2 lg:border-r-0'}"
			>
				{@render before?.()}
				{#each groups as group (group.key)}
					<section aria-label={group.title ?? name}>
						{#if group.title}
							<div
								class="sticky top-12 z-10 flex items-center justify-between bg-white px-2 pt-3 pb-1 text-[0.8125rem] lg:top-0"
							>
								<h2 class="font-semibold">
									{group.title}
									<span class="ml-0.5 font-normal text-[var(--mid)] tabular-nums"
										>{group.count}</span
									>
								</h2>
								{#if group.href && group.count > group.items.length}
									<a
										href={group.href}
										class="-my-1.5 py-1.5 font-medium text-link hover:text-primary"
										>Show all<span class="sr-only"> {group.title.toLowerCase()}</span></a
									>
								{/if}
							</div>
						{/if}
						<ul class="space-y-px pt-1">
							{#each group.items as entry (entry.id)}
								<li>
									{#if entry.kind === 'claims'}
										<a
											href={resolve(entry.href)}
											class="flex min-h-14 items-center gap-3 rounded-md px-2 py-2 hover:bg-[var(--color-granite-50)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
											>{@render content(entry)}</a
										>
									{:else}
										<button
											type="button"
											data-entry={entry.id}
											disabled={!ready || busy || (picked && !entry.selectable)}
											aria-pressed={picked ? picked.includes(entry.id) : undefined}
											aria-current={!picked && entry.id === item?.id ? 'true' : undefined}
											onclick={(event) => choose(event, entry)}
											class="flex min-h-14 w-full scroll-mt-24 items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-[var(--color-granite-50)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:bg-[var(--color-lakebed-100)] lg:scroll-mt-10 lg:aria-[current=true]:bg-[var(--color-lakebed-100)] forced-colors:lg:aria-[current=true]:border-l-4 {picked &&
											!entry.selectable
												? 'opacity-50'
												: ''}"
										>
											{#if picked}
												<span
													class="grid size-4 shrink-0 place-items-center rounded-[4px] border {picked.includes(
														entry.id
													)
														? 'border-primary bg-primary text-white'
														: 'border-input bg-white'}"
													>{#if picked.includes(entry.id)}<Check
															class="size-3.5"
															strokeWidth={3}
														/>{/if}</span
												>
											{/if}
											{@render content(entry)}
										</button>
									{/if}
								</li>
							{/each}
						</ul>
					</section>
				{/each}
				{#if footer}<div class="px-2 pt-3">{@render footer()}</div>{/if}
			</div>
			{#if item}
				<article
					data-review
					aria-label={item.title}
					class:max-lg:hidden={!open}
					class="flex min-h-[calc(100dvh-3rem-1px)] min-w-0 flex-col lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:pl-6 xl:pl-8"
				>
					<div
						class="sticky top-12 z-10 flex min-h-11 shrink-0 items-center gap-1 bg-white text-[0.8125rem] text-[var(--mid)] lg:top-0"
					>
						<Button variant="ghost" size="sm" class="-ml-2 lg:hidden" onclick={back}
							><ArrowLeft />{name}</Button
						>
						<span class="hidden lg:inline">{item.type}</span>
						<span class="ml-auto"></span>
						{#if groups.length === 1}<span class="mr-1 tabular-nums"
								>{offset + position + 1} of {groups[0].count}</span
							>{/if}
						{#if !picked}<span
								aria-hidden="true"
								title="Press J for the next item, K for the one before"
								class="mr-1 hidden gap-1 lg:pointer-fine:flex [&_kbd]:rounded [&_kbd]:border [&_kbd]:px-1.5 [&_kbd]:font-sans [&_kbd]:text-xs"
								><kbd>K</kbd><kbd>J</kbd></span
							>
							<Button
								variant="ghost"
								size="icon-sm"
								disabled={busy || position <= 0}
								aria-label="Previous"
								aria-keyshortcuts="k"
								title="Previous (K)"
								onclick={() => show(entries[position - 1], 'title')}><ChevronLeft /></Button
							>
							<Button
								variant="ghost"
								size="icon-sm"
								disabled={busy || position === entries.length - 1}
								aria-label="Next"
								aria-keyshortcuts="j"
								title="Next (J)"
								onclick={() => show(entries[position + 1], 'title')}><ChevronRight /></Button
							>{/if}
					</div>
					{#key item.id}{@render preview(item)}{/key}
				</article>
			{/if}
		</div>
	{:else}
		<div class="grid flex-1 place-items-center">{@render empty()}</div>
	{/if}
</div>
