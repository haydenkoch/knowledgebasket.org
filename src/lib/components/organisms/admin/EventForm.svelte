<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import type { EventItem } from '$lib/data/kb';
	import RichTextEditor from '$lib/components/molecules/RichTextEditor.svelte';
	import { getEventPricingSummary } from '$lib/utils/event-pricing';
	import { SITE_TIME_ZONE } from '$lib/utils/deadline';
	import { getEventTypeTags } from '$lib/utils/format';
	import AdminEditorSection from './AdminEditorSection.svelte';
	import AdminEditorShell from './AdminEditorShell.svelte';
	import AdminOptionChipsField from './AdminOptionChipsField.svelte';
	import ChoiceRow from './ChoiceRow.svelte';
	import DateField from './DateField.svelte';
	import OptionField from './OptionField.svelte';
	import SwitchField from './SwitchField.svelte';
	import TextField from './TextField.svelte';
	import {
		directoryOptions,
		getFormValue,
		missing,
		type DirectoryChoice,
		type EditorCheck,
		type Option,
		withCurrent
	} from './editor-support';

	let {
		event,
		organizations = [],
		venues = [],
		eventTypes,
		regionOptions = [],
		audienceOptions = [],
		costOptions = [],
		featuredBy,
		submission
	}: {
		/** Absent for a new event. */
		event?: EventItem & Record<string, unknown>;
		organizations?: DirectoryChoice[];
		venues?: DirectoryChoice[];
		eventTypes: string[];
		regionOptions?: Option[];
		audienceOptions?: Option[];
		costOptions?: Option[];
		/** The list that marks this event as featured, whatever the switch says. */
		featuredBy?: string;
		submission?: ComponentProps<typeof AdminEditorShell>['submission'];
	} = $props();

	let format = $derived(event?.eventFormat ?? '');
	let venue = $derived(event?.venueId ?? '');
	let allDay = $derived(event?.isAllDay ?? false);
	let startDay = $derived((event?.startDateInput ?? '').slice(0, 10));
	let lowest = $derived<number | null>(event?.priceMin ?? null);
	let highest = $derived<number | null>(event?.priceMax ?? null);
	let cost = $derived(event?.cost ?? '');
	/** Prices win over Cost on the site, and Cost fills in for one that is missing. */
	const priced = $derived.by(() => {
		const pricingTiers = event?.pricingTiers;
		if (lowest == null && highest == null && !pricingTiers?.some((tier) => tier.price != null))
			return null;
		return getEventPricingSummary({ cost, priceMin: lowest, priceMax: highest, pricingTiers })
			.summaryLabel;
	});
	const price = (field: HTMLInputElement) => (field.value === '' ? null : Number(field.value));
	let endDay = $derived((event?.endDateInput ?? '').slice(0, 10));
	const lastDay = $derived(endDay || startDay);
	const today = new Date().toLocaleDateString('en-CA', { timeZone: SITE_TIME_ZONE });
	let ends = $state<ReturnType<typeof DateField>>();

	function check(data: FormData): EditorCheck[] {
		const value = (name: string) => getFormValue(data, name);
		const list = missing(
			data,
			[
				['title', 'Title'],
				['startDate', 'Start date'],
				['endDate', 'End date'],
				['eventFormat', 'Format'],
				['location', format === 'online' ? 'Online location' : 'Location'],
				['region', 'Region'],
				['description', 'Description']
			],
			['title', 'startDate']
		);
		if (!value('eventUrl') && !value('registrationUrl'))
			list.push({ field: 'eventUrl', label: 'Event or sign-up link', empty: true });
		// A date without its time yet is ten characters long.
		const timed = (name: string) => value(name).length > 10;
		if (value('startDate') && !timed('startDate'))
			list.push({ field: 'startDate-time', label: 'Start time', empty: true, needed: true });
		if (value('endDate') && !timed('endDate'))
			list.push({ field: 'endDate-time', label: 'End time', empty: true, needed: true });
		else if (timed('startDate') && timed('endDate') && value('endDate') < value('startDate'))
			list.push({
				// On one day it is the time that is wrong.
				field:
					value('endDate').slice(0, 10) === value('startDate').slice(0, 10)
						? 'endDate-time'
						: 'endDate',
				label: 'Ends before it starts'
			});
		if (
			value('priceMin') &&
			value('priceMax') &&
			Number(value('priceMin')) > Number(value('priceMax'))
		)
			list.push({ field: 'priceMin', label: 'Lowest price is above the highest' });
		return list;
	}
</script>

<AdminEditorShell
	section="events"
	noun="event"
	listing={event}
	title={event?.title ?? ''}
	titlePlaceholder="Event title"
	extraStatus="cancelled"
	{featuredBy}
	canClone
	{submission}
	{check}
>
	{#snippet children()}
		<div data-label="Description">
			<RichTextEditor
				mode="staff"
				minHeight="45vh"
				placeholder="What can people expect at this event?"
				value={event?.description ?? ''}
				name="description"
			/>
		</div>
	{/snippet}
	{#snippet sidebar()}
		<DateField
			name="startDate"
			label="Starts"
			time
			{allDay}
			value={event?.startDateInput}
			onday={(day, before) => {
				startDay = day;
				ends?.follow(before, day);
			}}
			hint={lastDay && lastDay < today ? 'This date has already passed' : undefined}
		/>
		<DateField
			bind:this={ends}
			name="endDate"
			label="Ends"
			time
			{allDay}
			startTime="17:00"
			sameDay={startDay}
			onday={(day) => (endDay = day)}
			value={event?.endDateInput}
		/>
		<SwitchField name="isAllDay" label="All day" bind:checked={allDay} />
		<ChoiceRow
			name="eventFormat"
			label="Format"
			value={event?.eventFormat ?? ''}
			optional
			onchange={(value) => (format = value)}
			options={withCurrent(
				[
					{ value: 'in_person', label: 'In person' },
					{ value: 'online', label: 'Online' },
					{ value: 'hybrid', label: 'Hybrid' }
				],
				event?.eventFormat
			)}
		/>
		<OptionField
			name="venueId"
			label="Venue"
			value={event?.venueId}
			options={directoryOptions(venues)}
			onchange={(value) => (venue = value)}
		/>
		<TextField
			name="location"
			label={format === 'online' ? 'Online location' : 'Location'}
			value={event?.location}
			suggest={format === 'online' ? '' : venues.find(({ id }) => id === venue)?.name}
			hint={venue
				? 'Shown in lists. The event page shows the venue.'
				: format === 'online'
					? 'Such as Zoom or YouTube'
					: 'Venue and city'}
		/>
		<TextField name="eventUrl" label="Event page" type="url" value={event?.eventUrl} />
		<OptionField
			name="cost"
			label="Cost"
			value={event?.cost}
			options={costOptions}
			onchange={(value) => (cost = value)}
			hint={priced ? `With the prices below, the site shows ${priced}` : undefined}
		/>
		<OptionField name="region" label="Region" value={event?.region} options={regionOptions} />
		<AdminOptionChipsField
			name="types"
			label="Types"
			options={eventTypes.map((value) => ({ value, label: value }))}
			selected={event ? getEventTypeTags(event) : []}
			placeholder="Add types"
		/>

		<div class="-mb-4">
			<AdminEditorSection storageKey="events:links" title="Sign-up and online links">
				<TextField
					name="registrationUrl"
					label="Sign-up link"
					type="url"
					value={event?.registrationUrl}
				/>
				<DateField
					name="registrationDeadline"
					label="Sign-up deadline"
					value={event?.registrationDeadlineInput}
				/>
				<TextField name="waitlistUrl" label="Waitlist link" type="url" value={event?.waitlistUrl} />
				<TextField
					name="virtualEventUrl"
					label="Link to join online"
					type="url"
					value={event?.virtualEventUrl}
				/>
			</AdminEditorSection>
			<AdminEditorSection storageKey="events:details" title="Audience and tickets">
				<OptionField
					name="audience"
					label="Audience"
					value={event?.audience}
					options={audienceOptions}
				/>
				<div class="grid grid-cols-2 gap-3">
					<TextField
						name="priceMin"
						label="Lowest price"
						type="number"
						min="0"
						step="0.01"
						value={event?.priceMin}
						oninput={(typed) => (lowest = price(typed.currentTarget))}
					/>
					<TextField
						name="priceMax"
						label="Highest price"
						type="number"
						min="0"
						step="0.01"
						value={event?.priceMax}
						oninput={(typed) => (highest = price(typed.currentTarget))}
					/>
					<TextField
						name="capacity"
						label="Capacity"
						type="number"
						min="0"
						value={event?.capacity}
					/>
					<TextField
						name="ageRestriction"
						label="Ages"
						value={event?.ageRestriction}
						hint="Such as All ages"
					/>
				</div>
				<DateField name="doorsOpenAt" label="Doors open" time value={event?.doorsOpenAtInput} />
				<SwitchField name="soldOut" label="Sold out" checked={event?.soldOut ?? false} />
				<TextField
					name="accessibilityNotes"
					label="Accessibility"
					rows={3}
					value={event?.accessibilityNotes}
				/>
			</AdminEditorSection>
			<AdminEditorSection storageKey="events:relationships" title="Organizer and address">
				<OptionField
					name="organizationId"
					label="Organization"
					value={event?.organizationId}
					options={directoryOptions(organizations)}
				/>
				<TextField
					name="hostOrg"
					label="Host name"
					value={event?.hostOrg}
					hint="For a host that is not in the directory"
				/>
				<TextField
					name="address"
					label="Street address"
					value={event?.address}
					suggest={venues.find(({ id }) => id === venue)?.address ?? ''}
				/>
			</AdminEditorSection>
			<AdminEditorSection storageKey="events:contact" title="Contact, for staff only">
				<TextField name="contactName" label="Contact name" value={event?.contactName} />
				<TextField
					name="contactEmail"
					label="Contact email"
					type="email"
					value={event?.contactEmail}
				/>
				<TextField name="contactPhone" label="Contact phone" value={event?.contactPhone} />
			</AdminEditorSection>
			<AdminEditorSection storageKey="events:media" title="Tags">
				<TextField
					name="tags"
					label="Tags"
					rows={3}
					value={event?.tags?.join('\n')}
					hint="One per line"
				/>
			</AdminEditorSection>
		</div>
	{/snippet}
	{#snippet technical()}
		<TextField
			name="parentEventId"
			label="Main event ID"
			value={event?.parentEventId}
			hint="Set when this is one event in a series"
		/>
		<div class="grid grid-cols-2 gap-3">
			<TextField name="lat" label="Latitude" type="number" step="any" value={event?.lat} />
			<TextField name="lng" label="Longitude" type="number" step="any" value={event?.lng} />
		</div>
		<TextField
			name="pricingTiers"
			label="Ticket prices (JSON)"
			rows={3}
			value={event?.pricingTiers ? JSON.stringify(event.pricingTiers, null, 2) : '[]'}
		/>
	{/snippet}
</AdminEditorShell>
