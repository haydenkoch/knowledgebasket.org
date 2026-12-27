<script lang="ts">
	import ImagePlus from '@lucide/svelte/icons/image-plus';
	import { tick } from 'svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import ListingImage from './ListingImage.svelte';
	import { imageProblem, notifyForm, notPicture, webAddress } from './editor-support';

	/** A listing's picture or logo, shown whole. Click it or drop a file on it, or give a link. */
	let {
		imageUrl,
		status,
		kind = 'cover picture',
		field = 'imageUrl'
	}: {
		imageUrl?: string | null;
		status: string | null;
		kind?: 'cover picture' | 'logo';
		/** Where it is stored. Jobs and funding keep their logo in `imageUrl`. */
		field?: 'imageUrl' | 'logoUrl';
	} = $props();
	let link = $derived(imageUrl ?? '');
	let linking = $state(false);
	let files = $state<FileList>();
	let picker = $state<HTMLInputElement>();
	let linkField = $state<HTMLInputElement | null>(null);
	let local = $state('');
	let over = $state(false);
	const file = $derived(files?.[0]);
	let broken = $state('');
	const wrong = $derived(imageProblem(file));
	const problem = $derived(wrong || (local && broken === local ? notPicture : ''));
	$effect(() => picker?.setCustomValidity(problem));
	$effect(() => {
		if (!file || wrong) return;
		const url = URL.createObjectURL(file);
		local = url;
		return () => {
			URL.revokeObjectURL(url);
			local = '';
		};
	});
	// A saved upload comes back as an address, so the chosen file has done its job.
	$effect(() => {
		void imageUrl;
		if (picker) picker.value = '';
		files = undefined;
	});
	// A set height keeps the title in place while the picture loads.
	const size = $derived(kind === 'logo' ? 'h-20 max-w-full' : 'h-40 max-w-full');
	const filled = $derived(Boolean(local || link));

	async function remove() {
		if (picker) picker.value = '';
		files = undefined;
		link = '';
		linking = false;
		await notifyForm(linkField as HTMLInputElement | null);
		picker?.focus();
	}
	async function useLink() {
		linking = !linking;
		await tick();
		if (linking) linkField?.focus();
	}
</script>

<div
	data-label={kind === 'logo' ? 'Logo' : 'Cover picture'}
	class="mb-4 {filled ? '' : 'flex flex-wrap items-center gap-x-1'}"
>
	<div
		role="presentation"
		class="relative max-w-full overflow-hidden rounded-md has-[input[type=file]:focus-visible]:outline-2 has-[input[type=file]:focus-visible]:outline-ring {filled
			? 'w-fit border'
			: 'border border-dashed hover:border-ring hover:bg-muted/60'} {over
			? 'border-ring bg-muted outline-2 outline-ring'
			: ''}"
		ondragenter={() => (over = true)}
		ondragleave={() => (over = false)}
		ondrop={() => (over = false)}
	>
		{#if local && !problem}
			<img
				src={local}
				alt=""
				class="{size} bg-muted object-contain"
				onerror={() => (broken = local)}
			/>
		{:else if link}
			<div
				class="[&_img]:aspect-auto! {kind === 'logo'
					? '[&_img]:h-20!'
					: '[&_img]:h-40!'} [&_img]:max-h-none! [&_img]:w-auto! [&_img]:max-w-full! [&_img]:rounded-none! [&_img]:border-0! [&_img]:object-contain! [&:has(img)>p]:hidden"
			>
				<p class="px-4 py-3 text-sm text-[var(--mid)]">
					{status === 'published'
						? 'This picture did not load. Check the link or choose another.'
						: 'This picture is on another website. It can be shown here once the listing is published.'}
				</p>
				<ListingImage item={{ imageUrl: link, status }} large />
			</div>
		{:else}
			<div class="flex h-8 items-center gap-2 px-3 text-sm text-[var(--mid)]">
				<ImagePlus aria-hidden="true" class="size-4" />Add a {kind}
			</div>
		{/if}
		<input
			bind:this={picker}
			bind:files
			type="file"
			name={field === 'logoUrl' ? 'logo' : 'image'}
			accept="image/jpeg,image/png,image/webp"
			aria-label="{filled ? 'Replace' : 'Add a'} {kind}"
			title={filled ? 'Click or drop a picture to replace this one' : undefined}
			class="absolute inset-0 size-full cursor-pointer text-[0] opacity-0 file:size-full file:cursor-pointer"
		/>
	</div>
	<div
		class="flex min-h-8 flex-wrap items-center gap-x-1 text-sm text-[var(--mid)] {filled
			? 'mt-1 -ml-3'
			: ''}"
	>
		{#if filled}<Button type="button" size="sm" variant="ghost" onclick={remove}>Remove</Button
			>{/if}
		<Button type="button" size="sm" variant="ghost" aria-expanded={linking} onclick={useLink}
			>Use a link</Button
		>
		{#if problem}<p role="alert" class="pl-3 text-destructive">{problem}</p>
		{:else if file}<p class="min-w-0 truncate pl-3">{file.name}</p>{/if}
	</div>
	<div hidden={!linking} class="w-full pt-1">
		<Input
			id={field}
			name={field}
			inputmode="url"
			pattern="\s*([Hh][Tt][Tt][Pp][Ss]?://.+|/[^\/].*)"
			title="Start the link with https://"
			aria-label={kind === 'logo' ? 'Logo link' : 'Picture link'}
			bind:ref={linkField}
			bind:value={link}
			onchange={() => {
				link = webAddress(link);
				void notifyForm(linkField as HTMLInputElement | null);
			}}
		/>
	</div>
</div>
