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
		fundingStatusOptions,
		fundingFocusOptions,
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

	let fundingType = $state('');
	let status = $state('');
	let focus = $state('');
	let geography = $state('');

	$effect(() => {
		const v = form?.values;
		if (v) {
			if (v.funding_type != null) fundingType = v.funding_type;
			if (v.status != null) status = v.status;
			if (v.focus != null) focus = v.focus;
			if (v.geography != null) geography = v.geography;
		}
	});

	const successData = $derived(
		form?.success
			? {
					heading: 'Funding opportunity submitted',
					message: form.message ?? '',
					backHref: '/funding',
					backLabel: 'Back to Funding'
				}
			: null
	);

	onMount(() => {
		trackSubmissionStarted('funding');
	});
</script>

<svelte:head>
	<title>Submit a funding opportunity | Funding | Knowledge Basket</title>
	<meta
		name="description"
		content="Share grants, contracts, fellowships, or funding programs for Indigenous communities on Knowledge Basket."
	/>
	<meta name="robots" content="noindex,nofollow" />
</svelte:head>

<KbFormShell
	coil="funding"
	breadcrumbHref="/funding"
	breadcrumbLabel="Funding"
	pageTitle="Submit a funding opportunity"
	pageDescription="Share grants, contracts, fellowships, or funding programs."
	success={successData}
>
	{#snippet footerContent()}
		Listings are free. By submitting you agree to the <a
			href={resolve('/terms')}
			class="kb-text-link">Terms of Service</a
		>
		and
		<a href={resolve('/privacy')} class="kb-text-link">Privacy Policy</a>.
	{/snippet}
	<form
		method="POST"
		use:enhance={({ cancel }) => {
			if (submitting) return cancel();
			trackSubmissionSubmitted('funding');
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
						trackSubmissionCompleted('funding');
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

		<!-- Opportunity Details -->
		<div class="space-y-5 border-b border-[var(--border)] py-8">
			<h2 class="kb-detail-heading">Opportunity details</h2>

			<Field.Field>
				<Field.Label for="opportunity_name"
					>Opportunity name <span class="text-destructive">*</span></Field.Label
				>
				<Field.Content>
					<Input
						id="opportunity_name"
						name="opportunity_name"
						type="text"
						required
						value={form?.values?.opportunity_name ?? ''}
						placeholder="e.g. California Forest Stewardship Program"
						class="w-full"
					/>
				</Field.Content>
			</Field.Field>

			<Field.Field>
				<Field.Label for="funder"
					>Funder / organization <span class="text-destructive">*</span></Field.Label
				>
				<Field.Content>
					<Input
						id="funder"
						name="funder"
						type="text"
						required
						value={form?.values?.funder ?? ''}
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

			<div class="grid grid-cols-1 gap-5 sm:grid-cols-2">
				<Field.Field>
					<Field.Label for="funding_type">Type</Field.Label>
					<Field.Content>
						<input type="hidden" name="funding_type" value={fundingType} />
						<Select.Root type="single" bind:value={fundingType}>
							<Select.Trigger class="w-full">
								{data.choices.classifications.find((o) => o.value === fundingType)?.label ??
									'Choose type'}
							</Select.Trigger>
							<Select.Content>
								{#each data.choices.classifications as opt (opt.value)}
									<Select.Item value={opt.value} label={opt.label}>{opt.label}</Select.Item>
								{/each}
							</Select.Content>
						</Select.Root>
					</Field.Content>
				</Field.Field>

				<Field.Field>
					<Field.Label for="status">Status <span class="text-destructive">*</span></Field.Label>
					<Field.Content>
						<input type="hidden" name="status" value={status} />
						<Select.Root type="single" bind:value={status}>
							<Select.Trigger class="w-full">
								{fundingStatusOptions.find((o) => o.value === status)?.label ?? 'Choose status'}
							</Select.Trigger>
							<Select.Content>
								{#each fundingStatusOptions as opt (opt.value)}
									<Select.Item value={opt.value} label={opt.label}>{opt.label}</Select.Item>
								{/each}
							</Select.Content>
						</Select.Root>
					</Field.Content>
				</Field.Field>
			</div>

			<div class="grid grid-cols-1 gap-5 sm:grid-cols-2">
				<Field.Field>
					<Field.Label for="focus">Focus area</Field.Label>
					<Field.Content>
						<input type="hidden" name="focus" value={focus} />
						<Select.Root type="single" bind:value={focus}>
							<Select.Trigger class="w-full">
								{fundingFocusOptions.find((o) => o.value === focus)?.label ?? 'Choose focus'}
							</Select.Trigger>
							<Select.Content>
								{#each fundingFocusOptions as opt (opt.value)}
									<Select.Item value={opt.value} label={opt.label}>{opt.label}</Select.Item>
								{/each}
							</Select.Content>
						</Select.Root>
					</Field.Content>
				</Field.Field>

				<Field.Field>
					<Field.Label for="geography">Geography</Field.Label>
					<Field.Content>
						<input type="hidden" name="geography" value={geography} />
						<Select.Root type="single" bind:value={geography}>
							<Select.Trigger class="w-full">
								{data.choices.regions.find((o) => o.value === geography)?.label ??
									'Choose geography'}
							</Select.Trigger>
							<Select.Content>
								{#each data.choices.regions as opt (opt.value)}
									<Select.Item value={opt.value} label={opt.label}>{opt.label}</Select.Item>
								{/each}
							</Select.Content>
						</Select.Root>
					</Field.Content>
				</Field.Field>
			</div>

			<Field.Field>
				<Field.Label for="amount">Amount / range</Field.Label>
				<Field.Content>
					<Input
						id="amount"
						name="amount"
						type="text"
						value={form?.values?.amount ?? ''}
						placeholder="e.g. $25,000 – $500,000"
						class="w-full"
					/>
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
						placeholder="Describe the opportunity, eligibility, and how to apply."
						minHeight="180px"
						initialValue={form?.values?.description ?? ''}
					/>
				</Field.Content>
			</Field.Field>

			<Field.Field>
				<Field.Label for="apply_url">Application / more info URL</Field.Label>
				<Field.Content>
					<Input
						id="apply_url"
						name="apply_url"
						type="url"
						value={form?.values?.apply_url ?? ''}
						placeholder={placeholders.applyUrl}
						class="w-full"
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
			<Button variant="ghost" href={resolve('/funding')}>Cancel</Button>
		</div>
	</form>
</KbFormShell>
