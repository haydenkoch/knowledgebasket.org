<script lang="ts">
	import AdminPageHeader from '$lib/components/organisms/admin/AdminPageHeader.svelte';
	import * as Avatar from '$lib/components/ui/avatar/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { initials } from '$lib/admin/labels';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const roles: Record<string, { name: string; can: string }> = {
		admin: { name: 'Admin', can: 'You can change all listings, people and settings.' },
		moderator: {
			name: 'Moderator',
			can: 'You can review and publish listings and arrange the homepage.'
		},
		contributor: { name: 'Contributor', can: 'You can send in listings for review.' }
	};
	const role = $derived(roles[data.user?.role ?? 'contributor']);
</script>

<svelte:head><title>My account | KB Admin</title></svelte:head>

<div class="max-w-4xl pb-8">
	<AdminPageHeader title="My account">
		{#snippet actions()}<Button href="/account/settings" variant="outline" size="sm"
				>Edit account</Button
			>{/snippet}
	</AdminPageHeader>
	{#if data.user}
		<div class="flex items-center gap-4 border-y py-4">
			<Avatar.Root class="size-14">
				{#if data.user.image}<Avatar.Image src={data.user.image} alt="" />{/if}
				<Avatar.Fallback class="text-lg font-medium">{initials(data.user)}</Avatar.Fallback>
			</Avatar.Root>
			<div class="min-w-0 text-sm wrap-anywhere">
				<p class="font-medium">{data.user.name}</p>
				<p class="text-[var(--mid)]">{data.user.email}</p>
			</div>
		</div>
		<p class="py-3 text-sm">
			<span class="font-medium">{role?.name ?? data.user.role}</span>
			<span class="ml-2 text-[var(--mid)]">{role?.can}</span>
		</p>
	{/if}
</div>
