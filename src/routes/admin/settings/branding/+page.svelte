<script lang="ts">
	import { imageProblem, lostText } from '$lib/components/organisms/admin/editor-support';
	import { enhance } from '$app/forms';
	import { beforeNavigate } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import defaultLogo from '$lib/assets/logo.png';
	import AdminPageHeader from '$lib/components/organisms/admin/AdminPageHeader.svelte';
	import ImageField from '$lib/components/organisms/admin/ImageField.svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let chosen = $state<{ logo?: FileList; favicon?: FileList }>({});
	let saving = $state('');
	const images = $derived([
		{
			name: 'logo',
			title: 'Site logo',
			where: 'In the site header',
			current: data.logoUrl ?? defaultLogo,
			action: '?/uploadLogo'
		},
		{
			name: 'favicon',
			title: 'Site icon',
			where: 'On browser tabs',
			current: data.faviconUrl ?? '/favicon.svg',
			action: '?/uploadFavicon'
		}
	] as const);
	beforeNavigate(({ cancel, willUnload }) => {
		if (!chosen.logo?.length && !chosen.favicon?.length) return;
		if (willUnload || !confirm('Leave without saving your picture?')) cancel();
	});
</script>

<svelte:head><title>Logo and site icon | KB Admin</title></svelte:head>

<div class="max-w-4xl pb-8">
	<AdminPageHeader title="Logo and site icon" />
	<div class="divide-y border-t">
		{#each images as image (image.name)}
			<form
				method="POST"
				action={image.action}
				enctype="multipart/form-data"
				class="flex flex-wrap items-center gap-x-6 gap-y-3 py-4"
				use:enhance={({ cancel }) => {
					if (saving) return cancel();
					saving = image.name;
					return async ({ result, update }) => {
						saving = '';
						if (result.type === 'success') {
							await update();
							chosen[image.name] = undefined;
							toast.success(`${image.title} saved`);
						} else if (result.type === 'failure')
							toast.error(String(result.data?.error ?? 'That did not work. Try again.'));
						else if (result.type === 'error') toast.error(lostText(result));
					};
				}}
			>
				<div class="w-full sm:w-40">
					<h2 class="text-sm font-semibold">{image.title}</h2>
					<p class="text-[0.8125rem] text-[var(--mid)]">{image.where}</p>
				</div>
				<div class="min-w-0 flex-1">
					<ImageField
						name={image.name}
						label={image.title}
						src={image.current}
						bind:files={chosen[image.name]}
					/>
				</div>
				{#if chosen[image.name]?.length && !imageProblem(chosen[image.name]?.[0])}
					<Button type="submit" size="sm" aria-disabled={!!saving}
						>Save {image.title.toLowerCase()}</Button
					>
				{/if}
			</form>
		{/each}
	</div>
</div>
