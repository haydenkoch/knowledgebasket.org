<script lang="ts">
	import * as Popover from '$lib/components/ui/popover/index.js';
	import * as Command from '$lib/components/ui/command/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import Check from '@lucide/svelte/icons/check';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import X from '@lucide/svelte/icons/x';
	import { hasWords } from '$lib/search/fold';
	import { formatDisplayValue } from '$lib/utils/display';
	import { keepFocus, notifyForm } from './editor-support';

	type Option = {
		value: string;
		label: string;
	};

	interface Props {
		name: string;
		label: string;
		options: Option[];
		selected?: string[];
		/** Which label map names a stored value that is not in the list. */
		displayKey?: string;
		placeholder?: string;
		description?: string;
		emptyLabel?: string;
	}

	let {
		name,
		label,
		options,
		selected = [],
		displayKey,
		placeholder = 'Select options',
		description = '',
		emptyLabel = 'No match'
	}: Props = $props();

	let open = $state(false);
	const nameOf = (value: string) => formatDisplayValue(value, { key: displayKey });
	/** The choice a stored value stands for: "conference" is Conference, "tribal_gov" is Tribal governments. */
	function optionFor(value: string): Option {
		const name = nameOf(value).toLowerCase();
		return (
			options.find((option) => option.value === value) ??
			options.find((option) =>
				[option.label, nameOf(option.value)].some((other) => other.toLowerCase() === name)
			) ?? { value, label: nameOf(value) }
		);
	}
	/** Stored values stay as they are until they are taken off. A second one for the same choice goes. */
	let selectedValues = $derived(
		selected.filter(
			(value, index) =>
				selected.findIndex((other) => optionFor(other).value === optionFor(value).value) === index
		)
	);
	let input: HTMLInputElement;

	const selectedOptions = $derived(selectedValues.map(optionFor));
	const isChosen = (value: string) => selectedOptions.some((option) => option.value === value);

	function toggleValue(value: string) {
		selectedValues = isChosen(value)
			? selectedValues.filter((entry) => optionFor(entry).value !== value)
			: [...selectedValues, value];
		void notifyForm(input);
	}

	function removeValue(value: string) {
		selectedValues = selectedValues.filter((entry) => optionFor(entry).value !== value);
		void notifyForm(input);
		void keepFocus(() => document.getElementById(name));
	}
</script>

<div data-label={label} class="space-y-2">
	<div class="grid min-w-0 grid-cols-1 gap-1">
		<Label for={name}>{label}</Label>
		<input
			bind:this={input}
			type="hidden"
			{name}
			value={selectedValues.join('\n')}
			data-text={selectedOptions.map((option) => option.label).join(', ')}
		/>
		<Popover.Root bind:open>
			<Popover.Trigger
				id={name}
				type="button"
				aria-label={label}
				aria-describedby={description ? `${name}-hint` : undefined}
				class="inline-flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-sm shadow-xs"
			>
				<span class="truncate text-[var(--mid)]">{placeholder}</span>
				<ChevronDown class="h-4 w-4 opacity-60" />
			</Popover.Trigger>
			<Popover.Content class="w-(--bits-popover-anchor-width) min-w-52 p-0" align="end">
				<Command.Root filter={(_, typed, [name] = ['']) => Number(hasWords(name, typed))}>
					<Command.Input
						aria-label={`Search ${label.toLowerCase()}`}
						placeholder={`Search ${label.toLowerCase()}…`}
					/>
					<Command.List>
						<Command.Empty>{emptyLabel}</Command.Empty>
						{#each options as option}
							{@const selectedOption = isChosen(option.value)}
							<Command.Item
								value={`${option.label} ${option.value}`}
								keywords={[option.label]}
								onSelect={() => toggleValue(option.value)}
								class={`flex items-center gap-2 ${selectedOption ? 'bg-[var(--color-alpine-snow-100)]/70' : ''}`}
							>
								<span class="min-w-0 flex-1">{option.label}</span>
								{#if selectedOption}<Check aria-label="Chosen" class="size-4" />{/if}
							</Command.Item>
						{/each}
					</Command.List>
				</Command.Root>
			</Popover.Content>
		</Popover.Root>
	</div>

	{#if description}
		<p id="{name}-hint" class="text-xs text-[var(--mid)]">{description}</p>
	{/if}

	{#if selectedOptions.length > 0}
		<div class="flex flex-wrap gap-1.5">
			{#each selectedOptions as option}
				<Badge
					variant="secondary"
					class="max-w-full gap-1.5 rounded-md px-2 py-1 text-left wrap-anywhere whitespace-normal"
				>
					{option.label}
					<button
						type="button"
						class="relative inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full after:absolute after:-inset-1.5"
						onclick={() => removeValue(option.value)}
						aria-label={`Remove ${option.label}`}
					>
						<X class="h-3 w-3" />
					</button>
				</Badge>
			{/each}
		</div>
	{/if}
</div>
