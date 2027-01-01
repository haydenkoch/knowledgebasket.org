<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { page } from '$app/stores';
	import { onMount } from 'svelte';
	import {
		trackSubmissionCompleted,
		trackSubmissionStarted,
		trackSubmissionSubmitted
	} from '$lib/insights/events';
	import RichTextEditor from '$lib/components/molecules/RichTextEditor.svelte';
	import KbFormShell from '$lib/components/organisms/KbFormShell.svelte';
	import * as Select from '$lib/components/ui/select/index.js';
	import * as Field from '$lib/components/ui/field/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import {
		toolboxMediaTypeOptions,
		placeholders,
		suggestedOrganizations
	} from '$lib/data/formSchema';

	type FormResult = {
		success?: boolean;
		message?: string;
		error?: string;
		values?: Record<string, string>;
	} | null;
	let { data }: import('./$types').PageProps = $props();
	let form = $derived(
		($page as unknown as { form?: FormResult }).form ??
			(data as { form?: FormResult })?.form ??
			null
	);
	let descriptionHtml = $state('');
	let submitting = $state(false);
	// Set when the request itself fails; the form stays on screen with everything typed.
	let sendError = $state('');

	let mediaType = $state('');
	let category = $state('');

	$effect(() => {
		const v = form?.values;
		if (v) {
			if (v.media_type != null) mediaType = v.media_type;
			if (v.category != null) category = v.category;
		}
	});

	const successData = $derived(
		form?.success
			? {
					heading: 'Resource submitted',
					message: form.message ?? '',
					backHref: '/toolbox',
					backLabel: 'Back to Toolbox'
				}
			: null
	);

	onMount(() => {
		trackSubmissionStarted('toolbox');
	});
</script>

<svelte:head>
	<title>Submit a resource | Toolbox | Knowledge Basket</title>
	<meta
		name="description"
		content="Share a toolkit, guide, report, or template for Indigenous communities in the Knowledge Basket Toolbox."
	/>
	<meta name="robots" content="noindex,nofollow" />
</svelte:head>

<KbFormShell
	coil="toolbox"
	breadcrumbHref="/toolbox"
	breadcrumbLabel="Toolbox"
	pageTitle="Submit a resource"
	pageDescription="Add a link, report, toolkit, video, or other resource. The Toolbox prioritizes resources that support Indigenous sovereignty, cultural economies, land stewardship, and community self-determination."
	success={successData}
>
	{#snippet footerContent()}
		IFS will add the resource to the Toolbox if it aligns with our mission. By submitting you agree
		to the
		<a href={resolve('/terms')} class="kb-text-link">Terms of Service</a> and
		<a href={resolve('/privacy')} class="kb-text-link">Privacy Policy</a>.
	{/snippet}
	<form
		method="POST"
		use:enhance={({ cancel }) => {
			if (submitting) return cancel();
			trackSubmissionSubmitted('toolbox');
			submitting = true;
			sendError = '';
			return async ({ result, update }) => {
				try {
					if (result.type === 'error') {
						sendError =
							'We could not send this. Check your connection and try again. Nothing you typed has been lost.';
						return;
					}
					if (result.type === 'success') {
						trackSubmissionCompleted('toolbox');
						await update();
						return;
					}
					await update();
				} finally {
					submitting = false;
				}
			};
		}}
	>
		<!-- Lets the server refuse a submission whose session ended, instead of saving it without an owner. -->
		{#if data.user}<input type="hidden" name="signed_in" value="1" />{/if}
		{#if sendError || form?.error}
			<div
				role="alert"
				aria-live="assertive"
				class="mb-6 rounded-md border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive"
			>
				{sendError || form?.error}
			</div>
		{/if}

		<!-- Resource Details -->
		<div class="space-y-5 border-b border-[var(--border)] py-8">
			<h2 class="kb-detail-heading">Resource details</h2>

			<Field.Field>
				<Field.Label for="resource_title"
					>Resource title <span class="text-destructive">*</span></Field.Label
				>
				<Field.Content>
					<Input
						id="resource_title"
						name="resource_title"
						type="text"
						required
						value={form?.values?.resource_title ?? ''}
						placeholder="e.g. NCAI Tribal Economic Development Toolkit"
						class="w-full"
					/>
				</Field.Content>
			</Field.Field>

			<Field.Field>
				<Field.Label for="url">URL / link <span class="text-destructive">*</span></Field.Label>
				<Field.Content>
					<Input
						id="url"
						name="url"
						type="url"
						required
						value={form?.values?.url ?? ''}
						placeholder={placeholders.applyUrl}
						class="w-full"
					/>
				</Field.Content>
				<Field.Description>Public URL where the resource can be accessed.</Field.Description>
			</Field.Field>

			<div class="grid grid-cols-1 gap-5 sm:grid-cols-2">
				<Field.Field>
					<Field.Label for="media_type">Resource type</Field.Label>
					<Field.Content>
						<input type="hidden" name="media_type" value={mediaType} />
						<Select.Root type="single" bind:value={mediaType}>
							<Select.Trigger class="w-full">
								{toolboxMediaTypeOptions.find((o) => o.value === mediaType)?.label ??
									'Choose resource type'}
							</Select.Trigger>
							<Select.Content>
								{#each toolboxMediaTypeOptions as opt (opt.value)}
									<Select.Item value={opt.value} label={opt.label}>{opt.label}</Select.Item>
								{/each}
							</Select.Content>
						</Select.Root>
					</Field.Content>
				</Field.Field>

				<Field.Field>
					<Field.Label for="category">Category</Field.Label>
					<Field.Content>
						<input type="hidden" name="category" value={category} />
						<Select.Root type="single" bind:value={category}>
							<Select.Trigger class="w-full">
								{data.choices.classifications.find((o) => o.value === category)?.label ??
									'Choose category'}
							</Select.Trigger>
							<Select.Content>
								{#each data.choices.classifications as opt (opt.value)}
									<Select.Item value={opt.value} label={opt.label}>{opt.label}</Select.Item>
								{/each}
							</Select.Content>
						</Select.Root>
					</Field.Content>
				</Field.Field>
			</div>

			<Field.Field>
				<Field.Label for="source">Source / publisher</Field.Label>
				<Field.Content>
					<Input
						id="source"
						name="source"
						type="text"
						value={form?.values?.source ?? ''}
						placeholder={placeholders.organization}
						list="datalist-organizations"
						class="w-full"
					/>
					<datalist id="datalist-organizations">
						{#each suggestedOrganizations as org (org)}
							<option value={org}></option>
						{/each}
					</datalist>
				</Field.Content>
			</Field.Field>

			<Field.Field>
				<Field.Label for="description"
					>Description <span class="text-destructive">*</span></Field.Label
				>
				<Field.Content>
					<RichTextEditor
						bind:value={descriptionHtml}
						mode="plain"
						name="description"
						placeholder="Briefly describe what this resource is and why it's valuable for Indigenous communities and allies."
						minHeight="180px"
						initialValue={form?.values?.description ?? ''}
					/>
				</Field.Content>
			</Field.Field>
		</div>

		<!-- Contact Information -->
		<div class="space-y-5 py-8">
			<h2 class="kb-detail-heading">Your contact information</h2>
			<div class="grid grid-cols-1 gap-5 sm:grid-cols-2">
				<Field.Field>
					<Field.Label for="contact_name"
						>Your name <span class="text-destructive">*</span></Field.Label
					>
					<Field.Content>
						<Input
							id="contact_name"
							name="contact_name"
							type="text"
							required
							value={form?.values?.contact_name ?? ''}
							placeholder="First Last"
							class="w-full"
						/>
					</Field.Content>
				</Field.Field>
				<Field.Field>
					<Field.Label for="email">Your email <span class="text-destructive">*</span></Field.Label>
					<Field.Content>
						<Input
							id="email"
							name="email"
							type="email"
							required
							value={form?.values?.email ?? ''}
							placeholder={placeholders.email}
							class="w-full"
						/>
					</Field.Content>
				</Field.Field>
			</div>
			<p class="text-sm text-[var(--mid)]">
				Used for moderation and follow-up about this submission. Contact details are not published
				unless they become part of the approved listing.
			</p>
		</div>

		<!-- Form Actions -->
		<div class="flex items-center gap-3 pt-8">
			<Button type="submit" disabled={submitting} aria-busy={submitting}>
				{submitting ? 'Submitting…' : 'Submit for review'}
			</Button>
			<Button variant="ghost" href={resolve('/toolbox')}>Cancel</Button>
		</div>
	</form>
</KbFormShell>
