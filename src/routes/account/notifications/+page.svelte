<script lang="ts">
	import { enhance } from '$app/forms';
	import { trackNotificationPreferencesSaved } from '$lib/insights/events';
	import { updateAnalyticsPersonProperties } from '$lib/insights/provider.client';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Separator } from '$lib/components/ui/separator/index.js';
	import { Switch } from '$lib/components/ui/switch/index.js';

	let { data, form } = $props();

	const preferenceSections = [
		{
			label: 'Submission decisions',
			desc: 'When staff publish or decline something you submitted.',
			fields: [
				['emailSubmissionUpdates', 'Email', 'Sent to your verified account email.'],
				['inAppSubmissionUpdates', 'In your account', 'Shown here under Recent notifications.']
			]
		}
	] as const;
	type PreferenceKey = (typeof preferenceSections)[number]['fields'][number][0];
	type NotificationPreferenceState = Record<PreferenceKey, boolean>;

	function notificationPreferenceState(
		source: Partial<Record<PreferenceKey, boolean | null | undefined>>
	): NotificationPreferenceState {
		return {
			emailSubmissionUpdates: Boolean(source.emailSubmissionUpdates),
			inAppSubmissionUpdates: Boolean(source.inAppSubmissionUpdates)
		};
	}

	let preferences = $state(notificationPreferenceState({}));

	$effect(() => {
		preferences = notificationPreferenceState(data.preferences);
	});

	function notificationPreferencesSnapshot(formData: FormData) {
		return {
			emailSubmissionUpdates: formData.has('emailSubmissionUpdates'),
			inAppSubmissionUpdates: formData.has('inAppSubmissionUpdates')
		};
	}
</script>

<Card.Root>
	<Card.Header>
		<Card.Title role="heading" aria-level={2}>Delivery preferences</Card.Title>
		<Card.Description>Choose what we tell you about, and where.</Card.Description>
	</Card.Header>
	<Card.Content class="space-y-4">
		<form
			method="POST"
			action="?/savePreferences"
			class="space-y-6"
			use:enhance={({ formData }) => {
				const nextPreferences = notificationPreferencesSnapshot(formData);
				return async ({ result, update }) => {
					if (result.type === 'success') {
						trackNotificationPreferencesSaved(nextPreferences);
						updateAnalyticsPersonProperties({
							email_submission_updates: nextPreferences.emailSubmissionUpdates,
							in_app_submission_updates: nextPreferences.inAppSubmissionUpdates
						});
					}
					await update();
				};
			}}
		>
			{#each preferenceSections as section, si (section.label)}
				{#if si > 0}
					<Separator />
				{/if}
				<div class="space-y-1">
					<p class="text-base font-semibold">
						{section.label}
					</p>
					<p class="text-sm text-[var(--mid)]">{section.desc}</p>
				</div>
				<div class="divide-y divide-[var(--rule)]">
					{#each section.fields as [key, title, hint] (key)}
						<label
							class="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
							for={`pref-${key}`}
						>
							<div class="min-w-0 flex-1">
								<p class="text-sm font-medium">{title}</p>
								<p class="mt-0.5 text-sm text-[var(--mid)]">{hint}</p>
							</div>
							<Switch id={`pref-${key}`} name={key} value="on" bind:checked={preferences[key]} />
						</label>
					{/each}
				</div>
			{/each}
			<div class="pt-2">
				<Button type="submit">Save preferences</Button>
			</div>
		</form>
		<div class="space-y-1">
			{#if form?.preferencesSuccess}
				<p class="text-sm text-[var(--forest)]">
					{form.preferencesSuccess}
				</p>
			{/if}
		</div>
	</Card.Content>
</Card.Root>

<Card.Root>
	<Card.Header class="flex flex-row items-start justify-between gap-3 space-y-0">
		<div class="space-y-1.5">
			<Card.Title role="heading" aria-level={2}>Recent notifications</Card.Title>
			<Card.Description>
				{#if data.unreadCount > 0}
					<Badge class="mr-1.5 text-xs">
						{data.unreadCount} unread
					</Badge>
				{/if}
			</Card.Description>
		</div>
		{#if data.unreadCount > 0}
			<form method="POST" action="?/markAllRead">
				<Button type="submit" size="sm" variant="outline">Mark all read</Button>
			</form>
		{/if}
	</Card.Header>
	<Card.Content>
		{#if data.notifications.length === 0}
			<p class="text-base text-[var(--mid)]">No notifications yet.</p>
		{:else}
			<ul class="divide-y divide-[var(--rule)]">
				{#each data.notifications as notification (notification.id)}
					<li class="flex gap-3 py-4 first:pt-0 last:pb-0">
						<div class="pt-1.5">
							{#if !notification.read}
								<span class="block size-2 rounded-full bg-primary" aria-label="Unread"></span>
							{:else}
								<span class="block size-2 rounded-full bg-border" aria-hidden="true"></span>
							{/if}
						</div>
						<div class="min-w-0 flex-1 space-y-1">
							<p class="text-sm font-medium">{notification.title}</p>
							{#if notification.message}
								<p class="text-sm leading-6 text-muted-foreground">{notification.message}</p>
							{/if}
							<p class="text-sm text-[var(--mid)]">
								{new Date(notification.createdAt).toLocaleString()}
							</p>
							{#if notification.link || !notification.read}
								<div class="flex items-center gap-2 pt-1">
									{#if notification.link}
										<Button href={notification.link} size="sm" variant="outline">Open</Button>
									{/if}
									{#if !notification.read}
										<form method="POST" action="?/markRead">
											<input type="hidden" name="notificationId" value={notification.id} />
											<Button type="submit" size="sm" variant="ghost">Mark read</Button>
										</form>
									{/if}
								</div>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
		{/if}
	</Card.Content>
</Card.Root>
