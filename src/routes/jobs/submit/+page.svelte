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
	import KbFileDropzone from '$lib/components/molecules/KbFileDropzone.svelte';
	import * as Select from '$lib/components/ui/select/index.js';
	import * as Field from '$lib/components/ui/field/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import Checkbox from '$lib/components/ui/checkbox/checkbox.svelte';
	import {
		jobTypeOptions,
		jobLevelOptions,
		workArrangementOptions,
		placeholders,
		suggestedOrganizations,
		suggestedLocations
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

	let jobType = $state('');
	let region = $state('');
	let sector = $state('');
	let level = $state('');
	let workArrangement = $state('');
	let indigenousPriority = $state(false);

	$effect(() => {
		const v = form?.values;
		if (v) {
			if (v.job_type != null) jobType = v.job_type;
			if (v.region != null) region = v.region;
			if (v.sector != null) sector = v.sector;
			if (v.level != null) level = v.level;
			if (v.work_arrangement != null) workArrangement = v.work_arrangement;
		}
	});

	const successData = $derived(
		form?.success
			? {
					heading: 'Job submitted',
					message: form.message ?? '',
					backHref: '/jobs',
					backLabel: 'Back to jobs'
				}
			: null
	);

	onMount(() => {
		trackSubmissionStarted('job');
	});
</script>

<svelte:head>
	<title>Post a job | Job Board | Knowledge Basket</title>
	<meta
		name="description"
		content="Post a job opening with a Tribe, Native-led nonprofit, or Indigenous-serving organization on Knowledge Basket."
	/>
	<meta name="robots" content="noindex,nofollow" />
</svelte:head>

<KbFormShell
	coil="jobs"
	breadcrumbHref="/jobs"
	breadcrumbLabel="Jobs"
	pageTitle="Post a job"
	pageDescription="List a role with a Tribal entity, Indigenous-serving organization, or employer committed to Indigenous hiring."
	success={successData}
>
	{#snippet footerContent()}
		Listings are free. By submitting you agree to the
		<a href={resolve('/terms')} class="kb-text-link">Terms of Service</a> and
		<a href={resolve('/privacy')} class="kb-text-link">Privacy Policy</a>. Your contact details are
		not shown on the public listing.
	{/snippet}
	<form
		method="POST"
		enctype="multipart/form-data"
		use:enhance={({ cancel }) => {
			if (submitting) return cancel();
			trackSubmissionSubmitted('job');
			submitting = true;
			sendError = '';
			return async ({ result, update }) => {
				try {
					if (result.type === 'error') {
						sendError =
							'We could not send this. Check your connection and try again. Nothing you typed has been lost.';
						return;
					}
					if (result.type === 'success') trackSubmissionCompleted('job');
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

		<!-- Job Basics -->
		<div class="space-y-5 border-b border-[var(--border)] py-8">
			<h2 class="kb-detail-heading">Job basics</h2>

			<Field.Field>
				<Field.Label for="job_title">Job title <span class="text-destructive">*</span></Field.Label>
				<Field.Content>
					<Input
						id="job_title"
						name="job_title"
						type="text"
						required
						value={form?.values?.job_title ?? ''}
						placeholder="e.g. Cultural Resources Coordinator"
						class="w-full"
					/>
				</Field.Content>
			</Field.Field>

			<div class="grid grid-cols-1 gap-5 sm:grid-cols-2">
				<Field.Field>
					<Field.Label for="employer"
						>Hiring organization <span class="text-destructive">*</span></Field.Label
					>
					<Field.Content>
						<Input
							id="employer"
							name="employer"
							type="text"
							required
							value={form?.values?.employer ?? ''}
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
					<Field.Label for="job_type">Job type <span class="text-destructive">*</span></Field.Label>
					<Field.Content>
						<input type="hidden" name="job_type" value={jobType} />
						<Select.Root type="single" bind:value={jobType}>
							<Select.Trigger class="w-full">
								{jobTypeOptions.find((o) => o.value === jobType)?.label ?? 'Choose job type'}
							</Select.Trigger>
							<Select.Content>
								{#each jobTypeOptions as opt (opt.value)}
									<Select.Item value={opt.value} label={opt.label}>{opt.label}</Select.Item>
								{/each}
							</Select.Content>
						</Select.Root>
					</Field.Content>
				</Field.Field>
			</div>

			<div class="grid grid-cols-1 gap-5 sm:grid-cols-2">
				<Field.Field>
					<Field.Label for="location">Location</Field.Label>
					<Field.Content>
						<Input
							id="location"
							name="location"
							type="text"
							value={form?.values?.location ?? ''}
							placeholder={placeholders.location}
							list="datalist-locations"
							class="w-full"
						/>
						<datalist id="datalist-locations">
							{#each suggestedLocations as loc (loc)}
								<option value={loc}></option>
							{/each}
						</datalist>
					</Field.Content>
				</Field.Field>

				<Field.Field>
					<Field.Label for="region">Region</Field.Label>
					<Field.Content>
						<input type="hidden" name="region" value={region} />
						<Select.Root type="single" bind:value={region}>
							<Select.Trigger class="w-full">
								{data.choices.regions.find((o) => o.value === region)?.label ?? 'Choose region'}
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

			<div class="grid grid-cols-1 gap-5 sm:grid-cols-2">
				<Field.Field>
					<Field.Label for="sector">Sector <span class="text-destructive">*</span></Field.Label>
					<Field.Content>
						<input type="hidden" name="sector" value={sector} />
						<Select.Root type="single" bind:value={sector}>
							<Select.Trigger class="w-full">
								{data.choices.classifications.find((o) => o.value === sector)?.label ??
									'Choose sector'}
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
					<Field.Label for="level">Level</Field.Label>
					<Field.Content>
						<input type="hidden" name="level" value={level} />
						<Select.Root type="single" bind:value={level}>
							<Select.Trigger class="w-full">
								{jobLevelOptions.find((o) => o.value === level)?.label ?? 'Choose level'}
							</Select.Trigger>
							<Select.Content>
								{#each jobLevelOptions as opt (opt.value)}
									<Select.Item value={opt.value} label={opt.label}>{opt.label}</Select.Item>
								{/each}
							</Select.Content>
						</Select.Root>
					</Field.Content>
				</Field.Field>
			</div>

			<div class="grid grid-cols-1 gap-5 sm:grid-cols-2">
				<Field.Field>
					<Field.Label for="work_arrangement">Work arrangement</Field.Label>
					<Field.Content>
						<input type="hidden" name="work_arrangement" value={workArrangement} />
						<Select.Root type="single" bind:value={workArrangement}>
							<Select.Trigger class="w-full">
								{workArrangementOptions.find((o) => o.value === workArrangement)?.label ??
									'Choose arrangement'}
							</Select.Trigger>
							<Select.Content>
								{#each workArrangementOptions as opt (opt.value)}
									<Select.Item value={opt.value} label={opt.label}>{opt.label}</Select.Item>
								{/each}
							</Select.Content>
						</Select.Root>
					</Field.Content>
				</Field.Field>

				<Field.Field>
					<Field.Label for="application_deadline">Application deadline</Field.Label>
					<Field.Content>
						<Input
							id="application_deadline"
							name="application_deadline"
							type="date"
							value={form?.values?.application_deadline ?? ''}
							class="w-full"
						/>
					</Field.Content>
				</Field.Field>
			</div>

			<Field.Field>
				<Field.Label for="apply_url"
					>Apply or learn more URL <span class="text-destructive">*</span></Field.Label
				>
				<Field.Content>
					<Input
						id="apply_url"
						name="apply_url"
						type="url"
						required
						value={form?.values?.apply_url ?? ''}
						placeholder={placeholders.applyUrl}
						class="w-full"
					/>
				</Field.Content>
				<Field.Description>Link to application page or job posting.</Field.Description>
			</Field.Field>
		</div>

		<!-- Position Description -->
		<div class="space-y-5 border-b border-[var(--border)] py-8">
			<h2 class="kb-detail-heading">
				<label for="description">Position description <span class="text-destructive">*</span></label
				>
			</h2>
			<Field.Field>
				<Field.Content>
					<RichTextEditor
						bind:value={descriptionHtml}
						mode="plain"
						name="description"
						placeholder="Describe the role, key responsibilities, qualifications, and what makes this opportunity meaningful…"
						minHeight="220px"
						initialValue={form?.values?.description ?? ''}
					/>
				</Field.Content>
			</Field.Field>
		</div>

		<!-- Compensation & Benefits -->
		<div class="space-y-5 border-b border-[var(--border)] py-8">
			<h2 class="kb-detail-heading">Compensation &amp; benefits</h2>

			<div class="grid grid-cols-1 gap-5 sm:grid-cols-2">
				<Field.Field>
					<Field.Label for="compensation">Salary / compensation</Field.Label>
					<Field.Content>
						<Input
							id="compensation"
							name="compensation"
							type="text"
							value={form?.values?.compensation ?? ''}
							placeholder="e.g. $65,000–80,000"
							class="w-full"
						/>
					</Field.Content>
					<Field.Description
						>A range, DOE, or “Competitive” helps attract strong candidates.</Field.Description
					>
				</Field.Field>

				<Field.Field>
					<Field.Label for="benefits">Benefits</Field.Label>
					<Field.Content>
						<Input
							id="benefits"
							name="benefits"
							type="text"
							value={form?.values?.benefits ?? ''}
							placeholder="e.g. Health, 401k, PTO"
							class="w-full"
						/>
					</Field.Content>
				</Field.Field>
			</div>

			<label class="flex cursor-pointer items-start gap-3">
				<Checkbox
					name="indigenous_priority"
					value="yes"
					bind:checked={indigenousPriority}
					class="mt-0.5 shrink-0"
				/>
				<span class="text-foreground"
					>We prioritize Indigenous hiring for this role. The listing will say so.</span
				>
			</label>
		</div>

		<!-- Image -->
		<div class="space-y-5 border-b border-[var(--border)] py-8">
			<h2 class="kb-detail-heading">Logo (optional)</h2>
			<Field.Field>
				<Field.Label for="image">Hiring entity logo</Field.Label>
				<Field.Content>
					<KbFileDropzone
						name="image"
						hint="JPG, PNG, or WebP, 5 MB or smaller. This appears as the employer logo on the public listing."
					/>
				</Field.Content>
				<Field.Description>
					Uploaded files may be stored and reviewed by staff as part of moderation and publishing.
				</Field.Description>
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
			<Field.Field>
				<Field.Label for="contact_phone">Phone</Field.Label>
				<Field.Content>
					<Input
						id="contact_phone"
						name="contact_phone"
						type="tel"
						value={form?.values?.contact_phone ?? ''}
						placeholder={placeholders.phone}
						class="w-full sm:max-w-xs"
					/>
				</Field.Content>
				<Field.Description
					>Used only by IFS to follow up on your submission; not published.</Field.Description
				>
			</Field.Field>
			<p class="text-sm text-[var(--mid)]">
				Submission contact details are used for moderation, approval updates, and clarification
				questions.
			</p>
		</div>

		<!-- Form Actions -->
		<div class="flex items-center gap-3 pt-8">
			<Button type="submit" disabled={submitting} aria-busy={submitting}>
				{submitting ? 'Submitting…' : 'Submit for review'}
			</Button>
			<Button variant="ghost" href={resolve('/jobs')}>Cancel</Button>
		</div>
	</form>
</KbFormShell>
