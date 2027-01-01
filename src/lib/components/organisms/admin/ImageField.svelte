<script lang="ts">
	import { on } from 'svelte/events';
	import ImagePlus from '@lucide/svelte/icons/image-plus';
	import { imageProblem, notPicture } from './editor-support';

	/** An image picker that shows the picture instead of a file name. */
	let {
		name,
		label,
		src,
		hint = 'JPG, PNG or WebP, 5 MB or smaller',
		wide = false,
		required = false,
		files = $bindable()
	}: {
		name: string;
		label: string;
		src?: string | null;
		hint?: string;
		wide?: boolean;
		required?: boolean;
		files?: FileList;
	} = $props();
	const uid = $props.id();
	let preview = $state('');
	const file = $derived(files?.[0]);
	const wrong = $derived(imageProblem(file));
	let failed = $state('');
	const problem = $derived(wrong || (preview && failed === preview ? notPicture : ''));
	let picker = $state<HTMLInputElement>();
	$effect(() => picker?.setCustomValidity(problem));
	$effect(() => {
		if (!file || wrong) return;
		const url = URL.createObjectURL(file);
		preview = url;
		return () => {
			URL.revokeObjectURL(url);
			preview = '';
		};
	});
	const picture = $derived(preview || src);
	const shown = $derived(picture !== failed ? picture : '');
	// An onerror attribute would be written into the page, where the security policy blocks it.
	function watch(image: HTMLImageElement) {
		const from = picture ?? '';
		const fail = () => (failed = from);
		if (image.complete && !image.naturalWidth) fail();
		return on(image, 'error', fail);
	}
</script>

<div class="flex items-center gap-3">
	<label
		for={uid}
		class="grid shrink-0 cursor-pointer grid-rows-[100%] place-items-center overflow-hidden rounded-md border bg-muted text-[var(--mid)] hover:border-ring {wide
			? 'h-20 w-40'
			: 'size-16'}"
	>
		{#if shown}<img
				src={shown}
				alt=""
				class="size-full object-contain"
				{@attach watch}
			/>{:else}<ImagePlus aria-hidden="true" class="size-5" />{/if}
		<span class="sr-only">{label}</span>
	</label>
	<div class="relative min-w-0 text-sm">
		<input
			bind:this={picker}
			id={uid}
			{name}
			type="file"
			accept="image/jpeg,image/png,image/webp"
			{required}
			bind:files
			aria-describedby="{uid}-hint"
			class="peer sr-only"
		/>
		<label
			for={uid}
			aria-hidden="true"
			class="inline-flex h-8 cursor-pointer items-center rounded-md border px-3 font-medium whitespace-nowrap peer-focus-visible:outline-2 peer-focus-visible:outline-ring hover:bg-accent"
			>{picture ? 'Replace' : 'Choose picture'}</label
		>
		<p
			id="{uid}-hint"
			class="mt-1 text-xs {file?.name && !problem ? 'truncate' : ''} {problem
				? 'text-destructive'
				: 'text-[var(--mid)]'}"
			role={problem ? 'alert' : undefined}
		>
			{problem || file?.name || (picture && !shown ? 'This picture no longer opens' : hint)}
		</p>
	</div>
</div>
