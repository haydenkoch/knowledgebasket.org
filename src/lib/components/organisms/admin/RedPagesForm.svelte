<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import type { RedPagesItem } from '$lib/data/kb';
	import type { ListingChoices } from '$lib/server/taxonomy';
	import RichTextEditor from '$lib/components/molecules/RichTextEditor.svelte';
	import AdminEditorSection from './AdminEditorSection.svelte';
	import AdminEditorShell from './AdminEditorShell.svelte';
	import AdminOptionChipsField from './AdminOptionChipsField.svelte';
	import OptionField from './OptionField.svelte';
	import SwitchField from './SwitchField.svelte';
	import TextField from './TextField.svelte';
	import { directoryOptions, getFormValue, missing, type DirectoryChoice } from './editor-support';

	let {
		business,
		choices,
		organizations = [],
		submission
	}: {
		/** Absent for a new business. */
		business?: RedPagesItem;
		choices: ListingChoices;
		organizations?: DirectoryChoice[];
		submission?: ComponentProps<typeof AdminEditorShell>['submission'];
	} = $props();
	const socialLinks = $derived(
		Object.entries(business?.socialLinks ?? {})
			.map(([platform, url]) => `${platform}: ${url}`)
			.join('\n')
	);
	function check(data: FormData) {
		const reachable = ['website', 'email', 'phone', 'address'].some((name) =>
			getFormValue(data, name)
		);
		return missing(
			data,
			[
				['name', 'Business name'],
				['tribalAffiliation', 'Tribal affiliation'],
				...(reachable
					? ([
							['website', 'Website'],
							['email', 'Email'],
							['phone', 'Phone']
						] as const)
					: [['website', 'Website, email, phone or address'] as const]),
				['serviceType', 'Service'],
				['serviceArea', 'Service area'],
				['description', 'Description']
			],
			['name', 'tribalAffiliation', ...(reachable ? [] : ['website'])]
		);
	}
</script>

<AdminEditorShell
	section="red-pages"
	noun="business"
	titleField="name"
	listing={business}
	title={business?.name ?? business?.title ?? ''}
	titlePlaceholder="Business name"
	{submission}
	{check}
>
	{#snippet children()}
		<div data-label="Description">
			<RichTextEditor
				mode="staff"
				minHeight="45vh"
				placeholder="Tell people about this business…"
				value={business?.description ?? ''}
				name="description"
			/>
		</div>
	{/snippet}
	{#snippet sidebar()}
		<TextField
			name="tribalAffiliation"
			label="Tribal affiliation"
			required
			value={business?.tribalAffiliation}
		/>
		<OptionField
			name="serviceType"
			label="Service"
			value={business?.serviceType}
			options={choices.classifications}
		/>
		<OptionField
			name="serviceArea"
			label="Service area"
			value={business?.region ?? business?.serviceArea}
			options={choices.regions}
		/>
		<TextField name="website" label="Website" type="url" value={business?.website} />
		<TextField name="email" label="Email" type="email" value={business?.email} />
		<TextField name="phone" label="Phone" type="tel" value={business?.phone} />
		<SwitchField
			name="verified"
			label="Verified"
			hint="Staff have confirmed this business"
			checked={business?.verified ?? false}
		/>

		<div class="-mb-4">
			<AdminEditorSection storageKey="red-pages:contact" title="Address">
				<TextField name="address" label="Street address" value={business?.address} />
				<TextField name="city" label="City" value={business?.city} />
				<div class="grid grid-cols-2 gap-3">
					<TextField name="state" label="State" value={business?.state} />
					<TextField name="zip" label="ZIP" value={business?.zip} />
				</div>
			</AdminEditorSection>
			<AdminEditorSection storageKey="red-pages:identity" title="Ownership">
				<TextField name="ownerName" label="Owner" value={business?.ownerName} />
				<TextField
					name="tribalAffiliations"
					label="Other tribal affiliations"
					rows={2}
					value={business?.tribalAffiliations
						?.filter((name) => name !== business.tribalAffiliation)
						.join('\n')}
					hint="One per line, not shown to the public"
				/>
				<TextField
					name="ownershipIdentity"
					label="Ownership"
					rows={2}
					value={business?.ownershipIdentity?.join('\n')}
					hint="One per line, not shown to the public"
				/>
				<TextField
					name="certifications"
					label="Certifications"
					rows={2}
					value={business?.certifications?.join('\n')}
					hint="One per line"
				/>
				<OptionField
					name="organizationId"
					label="Organization"
					value={business?.organizationId}
					options={directoryOptions(organizations)}
				/>
			</AdminEditorSection>
			<AdminEditorSection storageKey="red-pages:classification" title="Categories">
				<AdminOptionChipsField
					name="serviceTypes"
					label="Other services"
					options={choices.classifications.filter((option) => option.value)}
					selected={business?.serviceTypes ?? []}
					placeholder="Add services"
				/>
				<TextField
					name="tags"
					label="Tags"
					rows={3}
					value={business?.tags?.join('\n')}
					hint="One per line"
				/>
			</AdminEditorSection>
			<AdminEditorSection storageKey="red-pages:links" title="Social links">
				<TextField
					name="socialLinks"
					label="Social links"
					rows={3}
					value={socialLinks}
					hint="Paste one web address per line"
				/>
			</AdminEditorSection>
		</div>
	{/snippet}
</AdminEditorShell>
