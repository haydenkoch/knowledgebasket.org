<script lang="ts">
	import { goto, afterNavigate } from '$app/navigation';
	import { useSidebar } from '$lib/components/ui/sidebar/index.js';
	import { onMount } from 'svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import Plus from '@lucide/svelte/icons/plus';
	import Search from '@lucide/svelte/icons/search';
	import type { SearchResponse } from '$lib/server/search-contracts';
	import * as CommandUi from '$lib/components/ui/command/index.js';
	import * as Dialog from '$lib/components/ui/dialog/index.js';
	import ListingImage from './ListingImage.svelte';
	import StatusBadge from './StatusBadge.svelte';
	import HealthBadge from './HealthBadge.svelte';
	import { healthLabel } from '$lib/admin/labels.js';
	import {
		MIN_SEARCH_QUERY_LENGTH,
		SEARCH_DEBOUNCE_MS,
		fetchSearchResponse,
		searchGroupsWithResults
	} from '$lib/search/search-client';

	type QuickLink = {
		label: string;
		meta: string;
		href: string;
	};

	const itemClass =
		'gap-3 rounded-md px-2 py-2 aria-selected:bg-[var(--color-lakebed-100)] aria-selected:text-[var(--dark)]';

	let { quickLinks, icons }: { quickLinks: QuickLink[]; icons: Record<string, typeof Plus> } =
		$props();
	// A page without its own icon shows its section's.
	const iconFor = ({ href, meta }: QuickLink) =>
		meta === 'Add' ? Plus : (icons[href] ?? icons[href.split(/[/?]/).slice(0, 3).join('/')]);
	const sidebar = useSidebar();
	afterNavigate(() => sidebar.setOpenMobile(false));
	let open = $state(false);
	let query = $state('');
	let search = $state<SearchResponse | null>(null);
	let loading = $state(false);
	let errorMessage = $state('');
	let timer: ReturnType<typeof setTimeout> | undefined;
	let controller: AbortController | null = null;
	let inputEl = $state<HTMLInputElement | null>(null);
	let shortcutLabel = $state('Ctrl K');
	// Moderators cannot open these pages, so finding them would only lead to a refusal.
	const adminOnly = ['organizations', 'venues'];
	const canOpen = (area: string) => quickLinks.some(({ href }) => href === '/admin/' + area);
	// What was typed is usually part of a name, so those results and their group come first.
	const named = (title: string) => Number(title.toLowerCase().includes(query.trim().toLowerCase()));
	const groups = $derived(
		searchGroupsWithResults(search?.groups ?? [])
			.filter(({ key }) => !adminOnly.includes(key) || canOpen(key))
			.map((group) => ({
				...group,
				results: group.results.toSorted((a, b) => named(b.title) - named(a.title))
			}))
			.toSorted((a, b) => named(b.results[0].title) - named(a.results[0].title))
	);
	const matches = $derived(
		quickLinks.filter((link) =>
			(link.label + ' ' + link.meta).toLowerCase().includes(query.trim().toLowerCase())
		)
	);
	$effect(() => {
		if (open) {
			setTimeout(() => inputEl?.focus(), 0);
		}
	});

	function resetState() {
		clearTimeout(timer);
		query = '';
		search = null;
		loading = false;
		errorMessage = '';
		controller?.abort();
	}

	async function runSearch(nextQuery: string) {
		const term = nextQuery.trim();
		if (term.length < MIN_SEARCH_QUERY_LENGTH) {
			controller?.abort();
			search = null;
			errorMessage = '';
			loading = false;
			return;
		}

		controller?.abort();
		const request = new AbortController();
		controller = request;
		loading = true;
		errorMessage = '';

		try {
			const response = await fetchSearchResponse(
				fetch,
				{
					q: term,
					surface: 'admin',
					scope: 'all',
					limit: 6,
					sort: 'relevance'
				},
				request
			);
			if (request.signal.aborted) return;
			// The server answers with the public search once someone is no longer signed in as staff.
			if (response.request.surface === 'admin') search = response;
			else errorMessage = 'You are signed out. Sign in again in another tab, then try again here.';
		} catch (error) {
			if (request.signal.aborted || (error as Error).name === 'AbortError') return;
			search = null;
			errorMessage = 'Search is not working right now. Try again in a moment.';
		} finally {
			if (!request.signal.aborted) loading = false;
		}
	}

	function onInput(event: Event) {
		controller?.abort();
		search = null;
		query = (event.currentTarget as HTMLInputElement).value;
		clearTimeout(timer);
		loading = query.trim().length >= MIN_SEARCH_QUERY_LENGTH;
		errorMessage = '';
		timer = setTimeout(() => void runSearch(query), SEARCH_DEBOUNCE_MS);
	}

	async function navigate(href: string) {
		open = false;
		resetState();
		await goto(href);
	}

	onMount(() => {
		if (navigator.platform.toLowerCase().includes('mac')) {
			shortcutLabel = '⌘K';
		}

		const handleKeydown = (event: KeyboardEvent) => {
			if (
				event.key === '/' &&
				!open &&
				!event.ctrlKey &&
				!event.metaKey &&
				!event.altKey &&
				event.target instanceof HTMLElement &&
				!event.target.closest('input,textarea,select,[contenteditable],[role="dialog"]')
			) {
				const field = document.querySelector<HTMLInputElement>(
					'#admin-main input[name="search"],#admin-main input[name="q"]'
				);
				event.preventDefault();
				if (field) field.focus();
				else open = true;
				return;
			}
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
				event.preventDefault();
				open = !open;
				if (!open) resetState();
				return;
			}
			if (event.key === 'Escape') {
				open = false;
				resetState();
			}
		};
		window.addEventListener('keydown', handleKeydown);
		return () => window.removeEventListener('keydown', handleKeydown);
	});
</script>

<Button
	type="button"
	variant="ghost"
	class="text-muted-foreground lg:w-52 lg:justify-start lg:border lg:bg-[var(--color-granite-50)]"
	size="sm"
	aria-label="Quick find"
	onclick={() => (open = true)}
>
	<Search class="h-4 w-4" />
	<span class="hidden sm:inline">Quick find</span>
	<kbd
		class="ml-auto hidden rounded border bg-white px-1.5 font-sans text-xs font-normal text-[var(--mid)] lg:inline"
	>
		{shortcutLabel}
	</kbd>
</Button>

<Dialog.Root
	bind:open={
		() => open,
		(value) => {
			open = value;
			if (!value) resetState();
		}
	}
>
	<Dialog.Content
		class="overflow-hidden border-[color:var(--rule)] bg-white p-0 shadow-lg sm:max-w-xl"
	>
		<Dialog.Header class="sr-only">
			<Dialog.Title>Quick find</Dialog.Title>
			<Dialog.Description>Type to find a listing or page, then press Enter.</Dialog.Description>
		</Dialog.Header>

		<CommandUi.Root
			shouldFilter={false}
			class="bg-white text-[var(--dark)] **:data-[slot=command-input-wrapper]:h-12 **:data-[slot=command-input-wrapper]:pe-12"
		>
			<CommandUi.Input
				bind:ref={inputEl}
				bind:value={query}
				oninput={onInput}
				placeholder="Find a listing or page…"
				class="text-base text-[var(--dark)] placeholder:text-[var(--mid)]"
			/>

			<CommandUi.List
				tabindex={0}
				class="max-h-[min(65dvh,27rem)] px-2 py-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
			>
				{#each [{ heading: 'Add', links: matches.filter((link) => link.meta === 'Add') }, { heading: 'Go to', links: matches.filter((link) => link.meta !== 'Add') }] as { heading, links } (heading)}
					{#if links.length}
						<CommandUi.Group {heading}>
							{#each links as link (link.href + link.label)}
								{@const Icon = iconFor(link)}
								<CommandUi.Item
									value={`${link.label} ${link.meta}`}
									onSelect={() => void navigate(link.href)}
									class={itemClass}
								>
									{#if Icon}<Icon aria-hidden="true" class="opacity-75" />{/if}
									<span class="font-medium">{link.label}</span>
									{#if heading !== 'Add'}<span class="ml-auto text-[0.8125rem] text-[var(--mid)]"
											>{link.meta}</span
										>{/if}
								</CommandUi.Item>
							{/each}
						</CommandUi.Group>
					{/if}
				{/each}
				{#if loading}
					<div class="px-4 py-6 text-sm text-[var(--mid)]">Searching…</div>
				{:else if errorMessage}
					<div class="px-4 py-6 text-sm text-[var(--color-ember-700)]">{errorMessage}</div>
				{:else if search && (groups.length || !matches.length)}
					{#if search?.experience.degraded && search.experience.degradedLabel}
						<div
							class="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
						>
							{search.experience.degradedLabel}
						</div>
					{/if}
					{#each groups as group (group.key)}
						<CommandUi.Group heading={group.label}>
							{#each group.results as result (result.scope + result.id)}
								{@const facts = result.meta.filter((fact) => !/^https?:/.test(fact)).slice(0, 2)}
								{@const health = result.scope === 'sources' ? result.meta[0] : ''}
								<CommandUi.Item
									value={result.scope + result.id}
									onSelect={() => void navigate(result.href)}
									class={itemClass}
								>
									<ListingImage
										item={{ imageUrl: result.imageUrl, status: result.status }}
										kind={result.scope}
									/>
									<span class="min-w-0 flex-1">
										<span class="block truncate font-medium">{result.title}</span>
										{#if result.scope !== 'sources' && facts.length}<span
												class="block truncate text-[0.8125rem] text-[var(--mid)]"
												>{#each facts as fact, i (i)}<span class:ml-2={i > 0}
														>{i ? ' ' : ''}{fact}</span
													>{/each}</span
											>{/if}
									</span>
									{#if health in healthLabel}<HealthBadge
											{health}
										/>{:else if result.kind === 'content'}<StatusBadge
											status={result.status}
										/>{/if}
								</CommandUi.Item>
							{/each}
						</CommandUi.Group>
					{:else}
						<p class="px-4 py-6 text-sm text-[var(--mid)]">
							No matches. Try another title or page.{canOpen('venues')
								? ''
								: ' Some pages are only for admins.'}
						</p>
					{/each}
				{/if}
			</CommandUi.List>

			<div
				class="hidden items-center gap-3 border-t border-[color:var(--rule)] px-4 py-2 text-xs text-[var(--mid)] sm:flex"
			>
				<span><kbd class="font-sans">↑↓</kbd> navigate</span>
				<span><kbd class="font-sans">↵</kbd> open</span>
				<span><kbd class="font-sans">esc</kbd> close</span>
			</div>
		</CommandUi.Root>
	</Dialog.Content>
</Dialog.Root>
