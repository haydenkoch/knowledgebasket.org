<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import type { FundingItem } from '$lib/data/kb';
	import type { ListingChoices } from '$lib/server/taxonomy';
	import RichTextEditor from '$lib/components/molecules/RichTextEditor.svelte';
	import { fundingFocusOptions, fundingStatusOptions } from '$lib/data/formSchema';
	import { eligibilityTypeLabels } from '$lib/utils/display';
	import AdminEditorSection from './AdminEditorSection.svelte';
	import AdminEditorShell from './AdminEditorShell.svelte';
	import AdminOptionChipsField from './AdminOptionChipsField.svelte';
	import DateField from './DateField.svelte';
	import OptionField from './OptionField.svelte';
	import SwitchField from './SwitchField.svelte';
	import TextField from './TextField.svelte';
	import {
		directoryOptions,
		getFormValue,
		missing,
		type DirectoryChoice,
		type EditorCheck
	} from './editor-support';

	let {
		funding,
		choices,
		organizations = [],
		submission
	}: {
		/** Absent for new funding. */
		funding?: FundingItem;
		choices: ListingChoices;
		organizations?: DirectoryChoice[];
		submission?: ComponentProps<typeof AdminEditorShell>['submission'];
	} = $props();
	let recurring = $derived(funding?.isRecurring ?? false);
	let match = $derived(funding?.matchRequired ?? false);
	/** Stored as most listings already have them, so one choice is one filter on the public page. */
	const applicants = [
		{ value: 'tribal_gov', label: 'Tribal governments' },
		{ value: 'nonprofit', label: 'Nonprofits' },
		{ value: 'for_profit', label: 'Businesses' },
		{ value: 'individual', label: 'Individuals' },
		{ value: 'Artists', label: 'Artists' },
		{ value: 'Students', label: 'Students' }
	];

	/** What was typed as the funder, to pick the organization with that name. */
	let funder = $derived(funding?.funderName ?? '');

	function check(data: FormData): EditorCheck[] {
		const value = (name: string) => getFormValue(data, name);
		const list = missing(
			data,
			[
				['title', 'Title'],
				['funderName', 'Funder'],
				['fundingType', 'Funding type'],
				['deadline', 'Deadline'],
				['amountDescription', 'Amount'],
				['applyUrl', 'Application link'],
				['region', 'Region'],
				['description', 'Description']
			],
			['title', 'funderName', 'applyUrl']
		);
		if (value('openDate') && value('deadline') && value('openDate') > value('deadline'))
			list.push({ field: 'openDate', label: 'Opening date is after the deadline' });
		if (
			value('amountMin') &&
			value('amountMax') &&
			Number(value('amountMin')) > Number(value('amountMax'))
		)
			list.push({ field: 'amountMin', label: 'Lowest amount is above the highest' });
		return list;
	}
</script>

<AdminEditorShell
	section="funding"
	noun="opportunity"
	listing={funding}
	title={funding?.title ?? ''}
	titlePlaceholder="Opportunity title"
	extraStatus="closed"
	{submission}
	{check}
>
	{#snippet children()}
		<div data-label="Description">
			<RichTextEditor
				mode="staff"
				minHeight="45vh"
				placeholder="What does this opportunity fund?"
				value={funding?.description ?? ''}
				name="description"
			/>
		</div>
	{/snippet}
	{#snippet sidebar()}
		<TextField
			name="funderName"
			label="Funder"
			required
			value={funding?.funderName}
			oninput={(event) => (funder = event.currentTarget.value)}
		/>
		<OptionField
			name="organizationId"
			label="Organization"
			value={funding?.organizationId}
			options={directoryOptions(organizations)}
			suggest={funder}
		/>
		<OptionField
			name="fundingType"
			label="Funding type"
			value={funding?.fundingType}
			options={choices.classifications}
			displayKey="funding_type"
		/>
		<DateField
			name="deadline"
			label="Deadline"
			value={funding?.deadline}
			hint="Closes after this date, or after 60 days without one. Rolling programs stay open."
		/>
		<TextField
			name="amountDescription"
			label="Amount"
			value={funding?.amountDescription}
			hint="As it should read, such as Up to $50,000"
		/>
		<TextField name="applyUrl" label="Application link" type="url" value={funding?.applyUrl} />
		<OptionField name="region" label="Region" value={funding?.region} options={choices.regions} />

		<div class="-mb-4">
			<AdminEditorSection storageKey="funding:eligibility" title="Who can apply">
				<AdminOptionChipsField
					name="eligibilityTypes"
					label="Applicants"
					options={applicants}
					selected={funding?.eligibilityTypes ?? []}
					displayKey="eligibility_type"
					placeholder="Add applicants"
				/>
				<TextField
					name="eligibilityType"
					label="Main applicant"
					value={eligibilityTypeLabels[funding?.eligibilityType ?? ''] ?? funding?.eligibilityType}
					hint="Such as Tribal government"
				/>
				<TextField
					name="geographicRestrictions"
					label="Where applicants must be"
					rows={2}
					value={funding?.geographicRestrictions}
				/>
			</AdminEditorSection>
			<AdminEditorSection storageKey="funding:details" title="Dates and amounts">
				<OptionField
					name="applicationStatus"
					label="Applications"
					value={funding?.applicationStatus}
					options={fundingStatusOptions}
					displayKey="application_status"
				/>
				<DateField name="openDate" label="Opens" value={funding?.openDate} />
				<DateField name="awardDate" label="Awards announced" value={funding?.awardDate} />
				<div class="grid grid-cols-2 gap-3">
					<TextField
						name="amountMin"
						label="Lowest"
						type="number"
						step="0.01"
						value={funding?.amountMin}
					/>
					<TextField
						name="amountMax"
						label="Highest"
						type="number"
						step="0.01"
						value={funding?.amountMax}
					/>
				</div>
				<TextField
					name="fundingTerm"
					label="Length of funding"
					value={funding?.fundingTerm}
					hint="Such as One year"
				/>
				<SwitchField name="isRecurring" label="Comes around again" bind:checked={recurring} />
				<TextField
					name="recurringSchedule"
					label="When it comes around"
					hidden={!recurring && !funding?.recurringSchedule}
					value={funding?.recurringSchedule}
					hint="Such as Opens every September"
				/>
				<SwitchField name="matchRequired" label="Matching funds needed" bind:checked={match} />
				<TextField
					name="matchRequirements"
					label="Matching funds"
					rows={2}
					hidden={!match && !funding?.matchRequirements}
					value={funding?.matchRequirements}
				/>
				<TextField
					name="eligibleCosts"
					label="Eligible costs"
					rows={2}
					value={funding?.eligibleCosts}
				/>
				<TextField
					name="fundingCycleNotes"
					label="Notes on the cycle"
					rows={2}
					value={funding?.fundingCycleNotes}
				/>
			</AdminEditorSection>
			<AdminEditorSection storageKey="funding:classification" title="Categories">
				<AdminOptionChipsField
					name="focusAreas"
					label="Focus areas"
					options={fundingFocusOptions.filter((option) => option.value)}
					selected={funding?.focusAreas ?? []}
					placeholder="Add focus areas"
				/>
				<AdminOptionChipsField
					name="fundingTypes"
					label="Other funding types"
					options={choices.classifications.filter((option) => option.value)}
					selected={funding?.fundingTypes ?? []}
					displayKey="funding_type"
					placeholder="Add types"
				/>
				<TextField
					name="tags"
					label="Tags"
					rows={3}
					value={funding?.tags?.join('\n')}
					hint="One per line"
				/>
			</AdminEditorSection>
			<AdminEditorSection storageKey="funding:contact" title="Contact">
				<TextField
					name="contactName"
					label="Contact name"
					value={funding?.contactName}
					hint="The public page shows only the email"
				/>
				<TextField
					name="contactEmail"
					label="Contact email"
					type="email"
					value={funding?.contactEmail}
				/>
				<TextField name="contactPhone" label="Contact phone" value={funding?.contactPhone} />
			</AdminEditorSection>
		</div>
	{/snippet}
</AdminEditorShell>
