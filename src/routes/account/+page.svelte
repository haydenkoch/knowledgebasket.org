<script lang="ts">
	import { enhance } from '$app/forms';
	import * as Card from '$lib/components/ui/card/index.js';
	import * as Avatar from '$lib/components/ui/avatar/index.js';
	import * as Field from '$lib/components/ui/field/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import Upload from '@lucide/svelte/icons/upload';
	import Trash2 from '@lucide/svelte/icons/trash-2';

	let { data, form } = $props();

	const userImage = $derived((data.user as { image?: string | null } | undefined)?.image ?? null);
	const name = $derived(data.user?.name ?? '');
	const initial = $derived((name || data.user?.email || 'A').charAt(0).toUpperCase());

	let fileInput: HTMLInputElement | null = $state(null);
	let previewUrl = $state<string | null>(null);
	let submitting = $state(false);

	function onFileChange() {
		const file = fileInput?.files?.[0];
		if (!file) {
			previewUrl = null;
			return;
		}
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		previewUrl = URL.createObjectURL(file);
	}

	const displayedImage = $derived(previewUrl ?? userImage);

	const activity = $derived([
		{ label: 'Saved listings', value: data.counts.bookmarks, href: '/account/saved' },
		{ label: 'Organizations followed', value: data.counts.follows, href: '/account/following' },
		{ label: 'Unread notifications', value: data.unreadCount, href: '/account/notifications' }
	] as const);
</script>

<Card.Root>
	<Card.Header>
		<Card.Title role="heading" aria-level={2}>Profile</Card.Title>
		<Card.Description>Your name and photo appear with anything you submit.</Card.Description>
	</Card.Header>
	<Card.Content>
		<form
			method="POST"
			action="?/updateProfile"
			enctype="multipart/form-data"
			use:enhance={() => {
				submitting = true;
				return async ({ update }) => {
					await update();
					submitting = false;
					if (previewUrl) URL.revokeObjectURL(previewUrl);
					previewUrl = null;
					if (fileInput) fileInput.value = '';
				};
			}}
			class="flex flex-col gap-6 sm:flex-row sm:items-start"
		>
			<div class="flex flex-col items-center gap-3">
				<Avatar.Root class="size-24 border border-border/70">
					{#if displayedImage}
						<Avatar.Image src={displayedImage} alt={name} class="object-cover" />
					{/if}
					<Avatar.Fallback class="bg-muted text-3xl font-semibold">
						{initial}
					</Avatar.Fallback>
				</Avatar.Root>
				<div class="flex gap-2">
					<Button type="button" variant="outline" size="sm" onclick={() => fileInput?.click()}>
						<Upload class="size-4" />
						Upload
					</Button>
					{#if userImage || previewUrl}
						<Button
							type="submit"
							variant="ghost"
							size="sm"
							name="removeAvatar"
							value="on"
							formnovalidate
							class="text-muted-foreground hover:text-destructive"
						>
							<Trash2 class="size-4" />
							Remove
						</Button>
					{/if}
				</div>
				<input
					bind:this={fileInput}
					id="profile-avatar"
					type="file"
					name="avatar"
					accept="image/jpeg,image/png,image/webp"
					aria-label="Upload profile image"
					onchange={onFileChange}
					class="sr-only"
				/>
			</div>

			<div class="flex-1 space-y-4">
				<Field.Field>
					<Field.Label for="profile-name">Display name</Field.Label>
					<Field.Content>
						<Input id="profile-name" name="name" value={name} maxlength={120} required />
					</Field.Content>
					<Field.Description>
						Your photo can be a JPG, PNG or WebP, 5 MB or smaller.
					</Field.Description>
				</Field.Field>
				{#if form?.profileError}
					<p class="text-sm text-destructive">{form.profileError}</p>
				{:else if form?.profileSuccess}
					<p class="text-sm text-[var(--forest)]">{form.profileSuccess}</p>
				{/if}
				<div class="flex items-center gap-2">
					<Button type="submit" disabled={submitting}>
						{submitting ? 'Saving…' : 'Save changes'}
					</Button>
				</div>
			</div>
		</form>
	</Card.Content>
</Card.Root>

<Card.Root>
	<Card.Header>
		<Card.Title role="heading" aria-level={2}>Activity</Card.Title>
	</Card.Header>
	<Card.Content>
		<ul class="divide-y divide-[var(--rule)]">
			{#each activity as row (row.href)}
				<li class="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
					<a href={row.href} class="kb-text-link">{row.label}</a>
					<span class="font-semibold tabular-nums">{row.value}</span>
				</li>
			{/each}
		</ul>
	</Card.Content>
</Card.Root>

<Card.Root>
	<Card.Header class="flex flex-row items-start justify-between gap-3 space-y-0">
		<div class="space-y-1.5">
			<Card.Title role="heading" aria-level={2}>Your organizations</Card.Title>
			<Card.Description>Organizations you can manage.</Card.Description>
		</div>
		<Button href="/account/organizations" variant="ghost" size="sm">View all</Button>
	</Card.Header>
	<Card.Content>
		{#if data.organizations.length === 0}
			<p class="text-base text-[var(--mid)]">
				You don't manage any organizations yet. Claim one from its public organization page.
			</p>
		{:else}
			<ul class="divide-y divide-[var(--rule)]">
				{#each data.organizations.slice(0, 5) as membership}
					<li class="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
						<div class="min-w-0">
							<p class="truncate font-medium">{membership.organization.name}</p>
							<p class="text-sm text-[var(--mid)]">
								<Badge
									variant="secondary"
									class="inline-block shrink-0 text-sm first-letter:uppercase"
								>
									{membership.role}
								</Badge>
							</p>
						</div>
						<Button href={`/orgs/${membership.organization.slug}`} size="sm" variant="outline">
							Open
						</Button>
					</li>
				{/each}
			</ul>
		{/if}
	</Card.Content>
</Card.Root>

<Card.Root>
	<Card.Header>
		<Card.Title role="heading" aria-level={2}>Claim activity</Card.Title>
		<Card.Description>Requests to manage an organization.</Card.Description>
	</Card.Header>
	<Card.Content>
		{#if data.claims.length === 0}
			<p class="text-base text-[var(--mid)]">No organization claims yet.</p>
		{:else}
			<ul class="divide-y divide-[var(--rule)]">
				{#each data.claims.slice(0, 5) as claim}
					<li class="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
						<div class="min-w-0">
							<p class="truncate text-sm font-medium">{claim.organization.name}</p>
							{#if claim.emailDomain}
								<p class="text-sm text-[var(--mid)]">Email domain {claim.emailDomain}</p>
							{/if}
						</div>
						<Badge variant="secondary" class="inline-block shrink-0 text-sm first-letter:uppercase">
							{claim.status}
						</Badge>
					</li>
				{/each}
			</ul>
		{/if}
	</Card.Content>
</Card.Root>
