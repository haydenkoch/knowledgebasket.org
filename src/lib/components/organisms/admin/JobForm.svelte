<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import type { JobItem } from '$lib/data/kb';
	import type { ListingChoices } from '$lib/server/taxonomy';
	import RichTextEditor from '$lib/components/molecules/RichTextEditor.svelte';
	import { jobLevelOptions, jobTypeOptions, workArrangementOptions } from '$lib/data/formSchema';
	import { jobPay, stripHtml } from '$lib/utils/format';
	import AdminEditorSection from './AdminEditorSection.svelte';
	import AdminEditorShell from './AdminEditorShell.svelte';
	import DateField from './DateField.svelte';
	import EditorExtra from './EditorExtra.svelte';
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
		job,
		choices,
		organizations = [],
		submission
	}: {
		/** Absent for a new job. */
		job?: JobItem;
		choices: ListingChoices;
		organizations?: DirectoryChoice[];
		submission?: ComponentProps<typeof AdminEditorShell>['submission'];
	} = $props();
	let priority = $derived(job?.indigenousPriority ?? false);
	let paidAs = $derived(job?.compensationType ?? '');
	let lowest = $derived(job?.compensationMin ?? null);
	let highest = $derived(job?.compensationMax ?? null);
	/** What the site shows while Pay is empty. */
	const paid = $derived(
		jobPay({ compensationType: paidAs, compensationMin: lowest, compensationMax: highest })
	);

	/** What was typed as the employer, to pick the organization with that name. */
	let employer = $derived(job?.employerName ?? '');

	function check(data: FormData): EditorCheck[] {
		const value = (name: string) => getFormValue(data, name);
		const list = missing(
			data,
			[
				['title', 'Title'],
				['employerName', 'Employer'],
				['jobType', 'Job type'],
				['workArrangement', 'Work arrangement'],
				['location', 'Location'],
				...(data.has('openUntilFilled') ? [] : [['applicationDeadline', 'Deadline'] as const]),
				...(stripHtml(value('applicationInstructions')).trim()
					? []
					: [['applyUrl', 'Application link or instructions'] as const]),
				['description', 'Description']
			],
			['title', 'employerName', 'applyUrl']
		);
		if (
			value('compensationMin') &&
			value('compensationMax') &&
			Number(value('compensationMin')) > Number(value('compensationMax'))
		)
			list.push({ field: 'compensationMin', label: 'Lowest pay is above the highest' });
		return list;
	}
</script>

<AdminEditorShell
	section="jobs"
	noun="job"
	listing={job}
	title={job?.title ?? ''}
	titlePlaceholder="Job title"
	extraStatus="closed"
	{submission}
	{check}
>
	{#snippet children()}
		<div data-label="Description">
			<RichTextEditor
				mode="staff"
				minHeight="14rem"
				placeholder="Describe the role and the work involved…"
				value={job?.description ?? ''}
				name="description"
			/>
		</div>
		<div class="mt-4 border-t pt-2">
			<EditorExtra
				name="qualifications"
				label="Qualifications"
				value={job?.qualifications}
				placeholder="Skills, experience and certificates"
			/>
			<EditorExtra
				name="benefits"
				label="Benefits"
				value={job?.benefits}
				placeholder="Health cover, retirement, time off"
			/>
			<EditorExtra
				name="applicationInstructions"
				label="Application instructions"
				value={job?.applicationInstructions}
				placeholder="What to send, and to whom"
			/>
		</div>
	{/snippet}
	{#snippet sidebar()}
		<TextField
			name="employerName"
			label="Employer"
			required
			value={job?.employerName}
			oninput={(event) => (employer = event.currentTarget.value)}
		/>
		<OptionField
			name="organizationId"
			label="Organization"
			value={job?.organizationId}
			options={directoryOptions(organizations)}
			suggest={employer}
		/>
		<OptionField
			name="jobType"
			label="Job type"
			value={job?.jobType?.replace('_', '-')}
			options={jobTypeOptions}
			displayKey="job_type"
		/>
		<OptionField
			name="workArrangement"
			label="Work arrangement"
			value={job?.workArrangement}
			options={workArrangementOptions}
			displayKey="work_arrangement"
		/>
		<TextField name="location" label="Location" value={job?.location} hint="City and state" />
		<DateField
			name="applicationDeadline"
			label="Deadline"
			value={job?.applicationDeadline}
			hint="Closes after this date. Without one, closes after 60 days unless open until filled."
		/>
		<SwitchField
			name="openUntilFilled"
			label="Open until filled"
			checked={job?.openUntilFilled ?? false}
		/>
		<TextField name="applyUrl" label="Application link" type="url" value={job?.applyUrl} />
		<TextField
			name="compensationDescription"
			label="Pay"
			value={job?.compensationDescription}
			hint={paid
				? `Left empty, the site shows ${paid} from the details below`
				: 'As it should read, such as $65,000 to $80,000 a year'}
		/>

		<div class="-mb-4">
			<AdminEditorSection storageKey="jobs:compensation" title="Pay details">
				<TextField
					name="compensationType"
					label="Paid as"
					value={job?.compensationType}
					hint="Such as Salary, Hourly or Stipend"
					oninput={(typed) => (paidAs = typed.currentTarget.value)}
				/>
				<div class="grid grid-cols-2 gap-3">
					<TextField
						name="compensationMin"
						label="Lowest"
						type="number"
						step="0.01"
						value={job?.compensationMin}
						oninput={(typed) => (lowest = Number(typed.currentTarget.value))}
					/>
					<TextField
						name="compensationMax"
						label="Highest"
						type="number"
						step="0.01"
						value={job?.compensationMax}
						oninput={(typed) => (highest = Number(typed.currentTarget.value))}
					/>
				</div>
			</AdminEditorSection>
			<AdminEditorSection storageKey="jobs:classification" title="Categories">
				<OptionField
					name="sector"
					label="Sector"
					value={job?.sector}
					options={choices.classifications}
				/>
				<OptionField
					name="seniority"
					label="Level"
					value={job?.seniority}
					options={jobLevelOptions}
					displayKey="seniority"
				/>
				<TextField
					name="department"
					label="Department"
					value={job?.department}
					hint="Not shown to the public"
				/>
				<TextField
					name="tags"
					label="Tags"
					rows={3}
					value={job?.tags?.join('\n')}
					hint="One per line"
				/>
			</AdminEditorSection>
			<AdminEditorSection storageKey="jobs:place" title="Address">
				<OptionField name="region" label="Region" value={job?.region} options={choices.regions} />
				<TextField
					name="address"
					label="Street address"
					value={job?.address}
					hint="Only staff see this and the ZIP. The public gets the city and state."
				/>
				<TextField name="city" label="City" value={job?.city} />
				<div class="grid grid-cols-2 gap-3">
					<TextField name="state" label="State" value={job?.state} />
					<TextField name="zip" label="ZIP" value={job?.zip} />
				</div>
			</AdminEditorSection>
			<AdminEditorSection storageKey="jobs:priority" title="Hiring preference">
				<SwitchField
					name="indigenousPriority"
					label="Indigenous priority"
					bind:checked={priority}
				/>
				<TextField
					name="tribalPreference"
					label="Tribal preference"
					hidden={!priority && !job?.tribalPreference}
					value={job?.tribalPreference}
					hint="The policy or a hiring note"
				/>
			</AdminEditorSection>
		</div>
	{/snippet}
</AdminEditorShell>
