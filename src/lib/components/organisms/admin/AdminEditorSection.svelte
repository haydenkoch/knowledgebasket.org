<script lang="ts">
	import { getContext, onMount, type Snippet } from 'svelte';
	import Disclosure from '$lib/components/organisms/admin/Disclosure.svelte';
	import { sectionHint, type EditorField } from './editor-support';
	let {
		storageKey,
		title,
		summary = true,
		children
	}: {
		storageKey: string;
		title: string;
		/** Say what is filled in beside the title. */
		summary?: boolean;
		children: Snippet;
	} = $props();
	const fields = getContext<() => Map<string, EditorField>>('editor-fields');
	let root: HTMLDivElement;
	let open = $state(false);
	const hint = $derived.by(() => {
		const all = summary && !open && fields();
		if (!all || !all.size) return;
		const names = [...root.querySelectorAll('[name]')].map((field) => field.getAttribute('name'));
		return sectionHint(
			title,
			[...new Set(names)].flatMap((name) => all.get(name ?? '') ?? [])
		);
	});
	const key = $derived('admin-editor-section:' + storageKey);
	let ready = $state(false);
	onMount(() => {
		open = localStorage.getItem(key) === '1';
		ready = true;
	});
	$effect(() => {
		if (ready) localStorage.setItem(key, open ? '1' : '0');
	});
</script>

<div bind:this={root} class="border-t border-border py-1">
	<Disclosure {title} {hint} bind:open
		><div class="grid min-w-0 gap-3 pt-1">{@render children()}</div></Disclosure
	>
</div>
