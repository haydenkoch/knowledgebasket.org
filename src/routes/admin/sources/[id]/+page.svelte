<script lang="ts">
	import { tick } from 'svelte';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { SubmitFunction } from '@sveltejs/kit';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import { toast } from 'svelte-sonner';
	import { settingsText } from '$lib/admin/source-settings';
	import AdminPageHeader from '$lib/components/organisms/admin/AdminPageHeader.svelte';
	import CheckField from '$lib/components/organisms/admin/CheckField.svelte';
	import Disclosure from '$lib/components/organisms/admin/Disclosure.svelte';
	import OptionField from '$lib/components/organisms/admin/OptionField.svelte';
	import SaveProblem from '$lib/components/organisms/admin/SaveProblem.svelte';
	import StatusBadge from '$lib/components/organisms/admin/StatusBadge.svelte';
	import TextField from '$lib/components/organisms/admin/TextField.svelte';
	import { keepFocus, lostText } from '$lib/components/organisms/admin/editor-support';
	import { unsavedChanges } from '$lib/components/organisms/admin/unsaved-changes.svelte';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { IsMobile } from '$lib/hooks/is-mobile.svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import { Spinner } from '$lib/components/ui/spinner/index.js';
	import { Switch } from '$lib/components/ui/switch/index.js';
	import {
		categoryLabel,
		coilLabel,
		formatDateTime,
		healthLabel,
		ingestionChoices,
		ingestionLabel,
		sourceStatusLabel,
		timeAgo
	} from '$lib/admin/labels';
	import { publishingModeOf, publishingModes } from '$lib/admin/source-publishing';
	import {
		adapterLabel,
		checkLost,
		checksPaused,
		coils,
		countOf,
		foundText,
		importProblem,
		isManual,
		readerAddress
	} from '$lib/admin/source-state';
	import { dateToSiteTimeInput } from '$lib/utils/deadline';

	let { data } = $props();
	/** Menu items for small windows only. Hidden by CSS, one would stop the arrow keys. */
	const narrow = new IsMobile(640);
	const source = $derived(data.source);

	let busy = $state<string>();
	let problem = $state('');
	/** Someone else saved first. */
	let conflict = $state(false);
	let technicalOpen = $state(false);
	let asking = $state<keyof typeof questions>();

	const cadences = {
		hourly: 'Every hour',
		every_6h: 'Every 6 hours',
		daily: 'Every day',
		weekly: 'Every week',
		biweekly: 'Every 2 weeks',
		monthly: 'Every month',
		manual: 'Only when staff check it'
	};
	const matching = {
		url_match: 'Same web address',
		title_fuzzy: 'Similar title',
		composite_key: 'Same title, date and place',
		content_hash: 'Same content',
		external_id: 'Same ID on the source'
	};
	const questions = {
		quarantineSource: {
			title: 'Put on hold',
			text: 'Use this when what it finds cannot be trusted. It will not be checked, and stays under Needs attention until someone removes the hold.',
			reason: 'quarantineReason',
			button: 'Put on hold',
			done: 'Source on hold'
		},
		deprecateSource: {
			title: 'Retire',
			text: 'It will not be checked any more. What it already found stays, and you can turn it on again from this page.',
			reason: undefined,
			button: 'Retire',
			done: 'Source retired'
		}
	};

	const manual = $derived(source.status === 'manual_only' || isManual(source.ingestionMethod));
	const on = $derived(
		source.enabled &&
			source.status === 'active' &&
			!manual &&
			!!source.adapterType &&
			source.fetchCadence !== 'manual'
	);
	const schedule = $derived.by(() => {
		if (source.status === 'deprecated') return 'Retired, so it is not being checked.';
		if (source.quarantined) return 'On hold, so it is not being checked.';
		if (manual) return 'Staff check this source by hand.';
		if (!source.adapterType) return 'First choose how the page is read.';
		if (source.status === 'paused')
			return ['Paused', source.pauseReason].filter(Boolean).join('. ');
		if (!on) return 'It is only checked when staff choose Check now.';
		if (data.ingestionUnavailable) return;
		if (!source.nextCheckAt || source.nextCheckAt <= new Date()) return 'The next check is due.';
		return `Next check ${formatDateTime(source.nextCheckAt)}`;
	});
	const id = $derived(source.id);
	type Settings = typeof source & { tags: typeof data.tags };
	/**
	 * Stored values as this page first showed them, for fields that hold unsaved words while the
	 * stored value changed. The words stay, and saving says that someone else changed the source.
	 */
	let held = $derived.by((): Partial<Settings> => {
		void id;
		return {};
	});
	const shown = $derived<Settings>({ ...source, tags: data.tags, ...held });
	// The switch turns checks off. Only a source paused before it did still says Paused.
	const statusChoices = $derived(
		Object.fromEntries(
			Object.entries(sourceStatusLabel).filter(
				([value]) => value !== 'paused' || shown.status === 'paused'
			)
		)
	);
	const loadedSettings = $derived(
		settingsText(
			// Turning checks on sets a first schedule by itself, so that one is nobody else's change.
			held.fetchCadence === 'manual' ? { ...shown, fetchCadence: source.fetchCadence } : shown,
			shown.tags
		)
	);
	/** Loads the new facts, without touching what was typed. */
	async function refresh() {
		const keys = unsaved.edited().flatMap((name) =>
			name === 'publishing'
				? ['reviewRequired', 'autoApprove', 'autoApplyUpdates']
				: name === 'fetchUrl'
					? // This box may show the address in the reader settings.
						['fetchUrl', 'adapterConfig']
					: [name === 'tagsText' ? 'tags' : name]
		);
		const pick = (keep: (key: string, value: unknown) => boolean) =>
			Object.fromEntries(Object.entries(shown).filter(([key, value]) => keep(key, value)));
		held = pick((key) => keys.includes(key));
		await unsaved.reload(invalidateAll);
		const now: Record<string, unknown> = { ...source, tags: data.tags };
		held = pick(
			(key, value) => keys.includes(key) && JSON.stringify(value) !== JSON.stringify(now[key])
		);
	}
	const stored = $derived(publishingModeOf(shown));
	let trust = $derived(shown.confidenceScore?.toString() ?? '');
	const reviewHref = $derived(resolve('/admin/sources/review') + '?sourceId=' + source.id);
	const runsHref = $derived(resolve('/admin/sources/[id]/runs', { id: source.id }));
	const setup = $derived(data.validation?.errors[0] ?? data.validation?.warnings[0]);
	const siteTime = (value: Date | null) => (value ? dateToSiteTimeInput(value) : '');

	/** Saves one thing and says so. Text typed in the form stays as it is. */
	const save =
		(done: string): SubmitFunction =>
		({ action, cancel }) => {
			if (busy || (action.search === '?/updateSource' && !unsaved.dirty)) return cancel();
			const place = document.activeElement as HTMLElement | null;
			busy = action.search.slice(2);
			problem = '';
			conflict = false;
			return async ({ result, update }) => {
				// A question stays open until the answer is saved, so a typed reason is never lost.
				if (result.type === 'success') asking = undefined;
				if (result.type === 'failure') {
					problem = String(result.data?.error ?? 'That was not saved.');
					conflict = result.status === 409;
					technicalOpen ||= problem.includes('Technical details');
				} else if (result.type === 'error') problem = lostText(result);
				if (result.type === 'redirect') await update();
				else if (result.type === 'success' && action.search === '?/updateSource') {
					held = {};
					await invalidateAll();
					await unsaved.settle();
				} else if (result.type === 'success') await refresh();
				busy = undefined;
				if (result.type === 'success') toast.success(done);
				void keepFocus(() =>
					action.search === '?/updateSource' ? place : document.getElementById('automatic')
				);
			};
		};

	async function openSetup(name: string) {
		if (!['sourceUrl', 'fetchCadence'].includes(name)) technicalOpen = true;
		await tick();
		const field = document.getElementById(name);
		field?.scrollIntoView({ block: 'center' });
		field?.focus();
	}

	const check: SubmitFunction = ({ cancel, submitter }) => {
		if (busy) return cancel();
		busy = 'check';
		problem = '';
		conflict = false;
		return async ({ result }) => {
			if (result.type === 'success') {
				const run = result.data?.importResult;
				toast.success(
					foundText(
						{
							itemsNew: run.dedupeCounts.new,
							itemsUpdated: run.dedupeCounts.update,
							candidatesCreated: run.candidatesCreated,
							autoApprovedCount: run.autoApprovedCount
						},
						source.coils
					)
				);
			} else if (result.type !== 'failure')
				problem = result.type === 'error' ? lostText(result) : checkLost;
			await refresh();
			if (result.type === 'failure') problem = importProblem(result.data?.error, data.checks[0]);
			busy = undefined;
			void keepFocus(() => submitter);
		};
	};

	let switchForm = $state<HTMLFormElement>();
	let form = $state<HTMLFormElement>();
	const unsaved = unsavedChanges(
		() => form,
		() => busy === 'updateSource'
	);
</script>

{#snippet choice(
	name: string,
	label: string,
	value: string | null,
	options: Record<string, string>,
	empty = ''
)}
	<OptionField
		{name}
		{label}
		{value}
		{empty}
		options={Object.entries(options).map(([value, label]) => ({ value, label }))}
	/>
{/snippet}

{#snippet ticks(name: string, legend: string, stored: string[], options: Record<string, string>)}
	<fieldset>
		<legend class="text-sm font-medium">{legend}</legend>
		<div class="flex flex-wrap gap-x-5">
			{#each Object.entries(options) as [value, label] (value)}
				<CheckField {name} {value} checked={stored.includes(value)}>{label}</CheckField>
			{/each}
		</div>
	</fieldset>
{/snippet}

<div class="space-y-3">
	{#snippet failure()}<SaveProblem
			text={asking ? '' : problem}
			href={conflict ? `/admin/sources/${source.id}` : undefined}
		/>{/snippet}
	<AdminPageHeader sticky title={source.name} standing={unsaved.standing} problem={failure}>
		{#snippet meta()}
			<StatusBadge label={data.state.label} tone={data.state.tone} />
			<span class="max-sm:hidden"
				>{source.lastCheckedAt
					? `Checked ${timeAgo(source.lastCheckedAt).toLowerCase()}`
					: 'Never checked'}</span
			>
			{#if data.waiting}<a href={reviewHref}>{countOf(data.waiting, source.coils)} to review</a
				>{/if}
			<a class="max-sm:hidden" href={source.sourceUrl} target="_blank" rel="external noreferrer"
				>Open the website</a
			>
		{/snippet}
		{#snippet actions()}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger>
					{#snippet child({ props })}
						<Button {...props} variant="ghost" size="icon-sm" aria-label="More actions"
							><Ellipsis /></Button
						>
					{/snippet}
				</DropdownMenu.Trigger>
				<DropdownMenu.Content align="end" class="w-52">
					<DropdownMenu.Item>
						{#snippet child({ props })}<a {...props} href={reviewHref}>Import review</a>{/snippet}
					</DropdownMenu.Item>
					{#if narrow.current}<DropdownMenu.Item>
							{#snippet child({ props })}<a
									{...props}
									href={source.sourceUrl}
									target="_blank"
									rel="external noreferrer">Open the website</a
								>{/snippet}
						</DropdownMenu.Item>{/if}
					<DropdownMenu.Separator />
					{#if !source.quarantined}<DropdownMenu.Item onSelect={() => (asking = 'quarantineSource')}
							>Put on hold…</DropdownMenu.Item
						>{/if}
					{#if source.status !== 'deprecated'}<DropdownMenu.Item
							onSelect={() => (asking = 'deprecateSource')}>Retire…</DropdownMenu.Item
						>{/if}
				</DropdownMenu.Content>
			</DropdownMenu.Root>
			<Button type="submit" form="edit-source" size="sm" aria-disabled={!!busy || !unsaved.dirty}
				><span>Save <span class="max-sm:sr-only">changes</span></span></Button
			>
		{/snippet}
	</AdminPageHeader>

	<!-- The header leaves room under its line; the side column starts right at it. -->
	<div class="grid items-start lg:-mt-3 lg:grid-cols-[minmax(0,1fr)_20rem]">
		<aside
			aria-label="Checks"
			class="min-w-0 space-y-3 max-lg:mb-4 max-lg:border-b max-lg:pb-4 lg:order-last lg:self-stretch lg:border-l lg:px-4 lg:pt-5 lg:pb-2"
		>
			{#if data.problem}<div class="space-y-1 text-sm">
					<p class="font-medium">{data.problem}.</p>
					<p>{data.step}</p>
					{#if data.fix}{@const { field, label } = data.fix}<button
							type="button"
							class="min-h-8 font-medium text-link hover:text-primary"
							onclick={() => openSetup(field)}>{label}</button
						>{/if}
				</div>{/if}
			<div>
				{#if !source.quarantined}<form
						bind:this={switchForm}
						method="POST"
						action={on ? '?/disableSource' : '?/resumeSource'}
						use:enhance={(input) =>
							save(on ? 'Automatic checks are off' : 'Automatic checks are on')(input)}
						class="flex min-h-8 items-center justify-between gap-3"
					>
						<label for="automatic" class="text-sm font-medium">Check automatically</label>
						<Switch
							id="automatic"
							aria-describedby={schedule ? 'schedule' : 'paused'}
							disabled={busy === 'disableSource' ||
								busy === 'resumeSource' ||
								(!on && (manual || !source.adapterType))}
							bind:checked={() => on, () => switchForm?.requestSubmit()}
						/>
					</form>{/if}
				{#if schedule}<p id="schedule" class="text-[0.8125rem] text-[var(--mid)]">
						{schedule}
					</p>{/if}
				{#if !source.quarantined && (manual || !source.adapterType)}<button
						type="button"
						class="min-h-8 text-sm font-medium text-link hover:text-primary"
						onclick={() =>
							openSetup(
								!manual
									? 'adapterType'
									: isManual(source.ingestionMethod)
										? 'ingestionMethod'
										: 'status'
							)}>{manual ? 'Change how it is checked' : 'Choose how it is read'}</button
					>{/if}
			</div>
			<div class="flex flex-wrap items-center gap-2">
				<form method="POST" action="{runsHref}?/runImport" use:enhance={check}>
					<Button
						type="submit"
						variant="outline"
						size="sm"
						disabled={!!data.ingestionUnavailable || !!busy || !source.adapterType}
						>{#if busy === 'check'}<Spinner />Checking…{:else}Check now{/if}</Button
					>
				</form>
				{#if source.quarantined}
					<form
						method="POST"
						action="?/unquarantineSource"
						use:enhance={save('The hold is removed')}
					>
						<Button type="submit" variant="outline" size="sm" disabled={!!busy}>Remove hold</Button>
					</form>
				{/if}
				{#if data.ingestionUnavailable}<p
						id="paused"
						class="basis-full text-[0.8125rem] text-[var(--mid)]"
					>
						{checksPaused}
					</p>{/if}
			</div>
			<section aria-labelledby="recent" class="border-t border-border pt-3">
				<h2 id="recent" class="mb-1 text-sm font-semibold">Recent activity</h2>
				<ul>
					{#each data.checks.slice(0, 5) as entry (entry.id)}
						<li class="flex items-start gap-2 py-1 text-sm">
							<span class="flex h-5 items-center"><StatusBadge label="" tone={entry.tone} /></span>
							<span class="min-w-0 flex-1">{entry.text}</span>
							<time
								datetime={entry.at.toISOString()}
								title={formatDateTime(entry.at)}
								class="shrink-0 text-[0.8125rem] text-[var(--mid)]">{timeAgo(entry.at)}</time
							>
						</li>
					{:else}<li class="text-[0.8125rem] text-[var(--mid)]">
							Each check will be listed here with what it found.
						</li>{/each}
				</ul>
				<a
					class="mt-1 flex min-h-8 w-fit items-center text-sm font-medium text-link hover:text-primary"
					href={runsHref}>Show all activity</a
				>
			</section>
		</aside>

		<form
			method="POST"
			id="edit-source"
			inert={busy === 'updateSource'}
			bind:this={form}
			oninput={unsaved.check}
			onchange={unsaved.check}
			action="?/updateSource"
			use:enhance={save('Changes saved')}
			class="max-w-[46rem] min-w-0 space-y-3 lg:pt-5 lg:pr-8 lg:pb-2 [&_textarea]:max-h-32"
			oninvalidcapture={(event) => {
				const panel = (event.target as HTMLElement).closest('details');
				if (panel) panel.open = true;
			}}
		>
			<!-- The switch and the hold are changed on their own; a save only repeats them. -->
			{#if source.enabled}<input type="hidden" name="enabled" value="on" />{/if}
			{#if source.quarantined}<input type="hidden" name="quarantined" value="on" />{/if}
			<input type="hidden" name="loadedSettings" value={loadedSettings} />
			<input type="hidden" name="loadedSourceUrl" value={shown.sourceUrl} />
			{#if readerAddress(shown.adapterConfig)}
				<input
					type="hidden"
					name="loadedReaderAddress"
					value={readerAddress(shown.adapterConfig)}
				/>
				<input type="hidden" name="loadedFetchUrl" value={shown.fetchUrl ?? ''} />
			{/if}
			<input type="hidden" name="loadedEnabled" value={String(source.enabled)} />
			<input type="hidden" name="loadedStatus" value={source.status} />
			<input type="hidden" name="loadedHealthStatus" value={source.healthStatus} />

			<div class="grid gap-3 sm:grid-cols-2">
				<TextField name="name" label="Name" value={shown.name} required />
				<TextField name="sourceUrl" label="Website" type="url" value={shown.sourceUrl} required />
			</div>
			{@render ticks(
				'coils',
				'Brings in',
				shown.coils,
				Object.fromEntries(coils.map((coil) => [coil, coilLabel[coil]]))
			)}
			<div class="grid gap-3 sm:grid-cols-2">
				{@render choice('fetchCadence', 'How often it is checked', shown.fetchCadence, cadences)}
			</div>
			<TextField name="description" label="Description" value={shown.description} rows={2} />

			<section aria-labelledby="publishing" class="space-y-3 border-t pt-4">
				<h2 id="publishing" class="text-sm font-semibold">Publishing</h2>
				<div class="grid gap-3 sm:grid-cols-2">
					<OptionField
						name="confidenceScore"
						label="Trust level"
						value={shown.confidenceScore?.toString()}
						empty="Not set"
						options={['1, lowest', '2', '3', '4', '5, highest'].map((label) => ({
							value: label[0],
							label
						}))}
						onchange={(value) => (trust = value)}
					/>
				</div>
				<fieldset aria-describedby="publishing-hint">
					<legend class="sr-only">Publishing</legend>
					{#each publishingModes as mode (mode.value)}
						<label class="flex min-h-8 items-center gap-2 text-sm has-disabled:text-[var(--mid)]">
							<input
								type="radio"
								name="publishing"
								value={mode.value}
								checked={stored === mode.value}
								disabled={mode.value !== 'review' && stored !== mode.value && Number(trust) < 4}
								class="size-4 shrink-0 accent-primary"
							/>{mode.label}
						</label>
					{/each}
					<p id="publishing-hint" class="mt-1 max-w-prose text-[0.8125rem] text-[var(--mid)]">
						Automatic publishing needs a trust level of 4 or 5. Items with a problem still go to
						review, and changes never replace what staff wrote.
					</p>
				</fieldset>
			</section>

			<Disclosure title="Technical details" bind:open={technicalOpen}>
				<div class="space-y-4 pl-5.5">
					<p class="text-sm text-[var(--mid)]">
						{#if !data.validation}The setup cannot be tested while checks are paused.
						{:else if setup}Setup: {setup}
						{:else}The setup is ready.{/if}
					</p>
					<div class="grid gap-3 sm:grid-cols-2">
						{@render choice('status', 'Status', shown.status, statusChoices)}
						{@render choice('healthStatus', 'Health', shown.healthStatus, healthLabel)}
						{@render choice(
							'ingestionMethod',
							'How it is checked',
							shown.ingestionMethod,
							shown.ingestionMethod === 'manual_with_reminder' ? ingestionLabel : ingestionChoices
						)}
						{@render choice(
							'adapterType',
							'How the page is read',
							shown.adapterType,
							shown.adapterType && !(shown.adapterType in adapterLabel)
								? { ...adapterLabel, [shown.adapterType]: shown.adapterType }
								: adapterLabel,
							'Not set'
						)}
						{@render choice(
							'sourceCategory',
							'Type of organization',
							shown.sourceCategory,
							categoryLabel,
							'Not set'
						)}
						<TextField
							name="fetchUrl"
							label="Feed address"
							value={readerAddress(shown.adapterConfig) || shown.fetchUrl}
							type="url"
						/>
						<TextField name="homepageUrl" label="Home page" value={shown.homepageUrl} type="url" />
						<TextField
							name="nextCheckAt"
							label="Next check (Pacific time)"
							value={siteTime(shown.nextCheckAt)}
							type="datetime-local"
						/>
						<TextField
							name="quarantineReason"
							label="Reason for the hold"
							value={shown.quarantineReason}
						/>
						<TextField name="ownerUserId" label="Owner user ID" value={shown.ownerUserId} />
						<TextField name="adapterVersion" label="Reader version" value={shown.adapterVersion} />
					</div>
					{@render ticks(
						'dedupeStrategies',
						'Treat as already listed when',
						shown.dedupeStrategies,
						matching
					)}
					<TextField
						name="adapterConfig"
						label="Reader settings (JSON)"
						value={JSON.stringify(shown.adapterConfig ?? {}, null, 2)}
						rows={6}
					/>
					<TextField
						name="stewardNotes"
						label="Notes for staff"
						value={shown.stewardNotes}
						rows={3}
					/>
					<TextField
						name="tagsText"
						label="Tags"
						value={shown.tags.map((tag) => `${tag.tagKey}=${tag.tagValue}`).join('\n')}
						rows={3}
						hint="One key=value pair on each line."
					/>
				</div>
			</Disclosure>
		</form>
	</div>
</div>

<AlertDialog.Root
	open={!!asking}
	onOpenChange={(now) => {
		if (now) return;
		asking = undefined;
		problem = '';
	}}
>
	<AlertDialog.Content busy={!!busy}>
		{#if asking}
			{@const question = questions[asking]}
			<form method="POST" action="?/{asking}" use:enhance={save(question.done)} class="contents">
				<AlertDialog.Header>
					<AlertDialog.Title class="wrap-anywhere"
						>{question.title} “{source.name}”?</AlertDialog.Title
					>
					<AlertDialog.Description>{question.text}</AlertDialog.Description>
				</AlertDialog.Header>
				{#if question.reason}
					<div class="space-y-1">
						<label for="reason" class="text-sm font-medium">Reason (optional)</label>
						<Textarea id="reason" name={question.reason} rows={2} />
					</div>
				{/if}
				{#if problem}<p role="alert" class="text-sm text-destructive">{problem}</p>{/if}
				<AlertDialog.Footer>
					<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
					<AlertDialog.Action type="submit" aria-disabled={!!busy}
						>{question.button}</AlertDialog.Action
					>
				</AlertDialog.Footer>
			</form>
		{/if}
	</AlertDialog.Content>
</AlertDialog.Root>
