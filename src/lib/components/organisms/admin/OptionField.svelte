<script lang="ts">
	import { untrack } from 'svelte';
	import Check from '@lucide/svelte/icons/check';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import * as Command from '$lib/components/ui/command/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import * as Select from '$lib/components/ui/select/index.js';
	import { hasWords } from '$lib/search/fold';
	import { notifyForm, withCurrent, type Option } from './editor-support';

	/** One choice from a list. Long lists can be searched. */
	let {
		name,
		label,
		value,
		options,
		displayKey,
		required = false,
		empty = required ? '' : 'Not set',
		hint,
		suggest = '',
		onchange
	}: {
		name: string;
		label: string;
		value?: string | null;
		options: readonly Option[];
		/** Which label map names a stored value that is not in the list. */
		displayKey?: string;
		/** The choice that clears it. Pass '' when one must always be chosen. */
		empty?: string;
		required?: boolean;
		hint?: string;
		/** When this name changes to exactly that of a choice, that choice is picked. */
		suggest?: string;
		onchange?: (value: string) => void;
	} = $props();
	// A reload with the same stored value leaves an unsaved choice alone.
	const stored = $derived(value ?? '');
	let current = $derived(stored);
	let open = $state(false);
	let input: HTMLInputElement;
	const choices = $derived(withCurrent(withCurrent(options, value, displayKey), current));
	const text = $derived(choices.find((option) => option.value === current)?.label ?? '');
	/** "Until someone restores it" is a real answer; "Not set" is not. */
	const unset = $derived(!text && (!empty || empty === 'Not set'));
	const all = $derived(empty ? [{ value: '', label: empty }, ...choices] : choices);
	const named = $derived(`${name}-label ${name}`);

	function pick(next: string) {
		settled = { value: next, name: wanted };
		choose(next);
	}
	function choose(next: string) {
		current = next;
		open = false;
		onchange?.(next);
		void notifyForm(input);
	}

	const wanted = $derived(suggest.trim().toLowerCase());
	/** The choice that was stored or made by hand, and the name that came with it. */
	let settled = { value: '', name: '' };
	let read: string | undefined;
	const plain = ({ name, label }: Option) => (name ?? label).toLowerCase();
	const nameOf = (value: string) => {
		const option = options.find((option) => option.value === value);
		return option && plain(option);
	};
	$effect(() => {
		const [name, from] = [wanted, stored];
		untrack(() => {
			if (read !== from) {
				read = from;
				settled = { value: from, name };
				return;
			}
			const { value, name: old } = settled;
			// Two choices with one name are left for the person to tell apart.
			const same = options.filter((option) => plain(option) === name);
			const match = same.length === 1 ? same[0].value : undefined;
			// A choice with the old name goes when that name does.
			const next = name === old ? value : (match ?? (nameOf(value) === old ? '' : value));
			if (next !== current) choose(next);
		});
	});
	const described = $derived(
		[required && `${name}-required`, hint && `${name}-hint`].filter(Boolean).join(' ') || undefined
	);
</script>

<div data-label={label} class="min-w-0 space-y-1">
	<div class="flex items-baseline justify-between gap-2">
		<Label id="{name}-label" for={name}>{label}</Label>
		{#if required}<span id="{name}-required" class="text-xs leading-none text-[var(--mid)]"
				>Required</span
			>{/if}
	</div>
	<input bind:this={input} type="hidden" {name} value={current} data-text={text} />
	{#if choices.length <= 10}
		<Select.Root type="single" value={current} onValueChange={pick}>
			<Select.Trigger
				id={name}
				aria-labelledby={named}
				aria-describedby={described}
				class="w-full min-w-0"
			>
				<span class="truncate {unset ? 'text-[var(--mid)]' : 'text-foreground'}"
					>{text || empty || 'Choose'}</span
				>
			</Select.Trigger>
			<Select.Content aria-labelledby="{name}-label" class="max-w-[min(24rem,calc(100vw-1.5rem))]">
				{#each all as option (option.value)}
					<Select.Item value={option.value} label={option.label}>{option.label}</Select.Item>
				{/each}
				{#if !choices.length}<p class="px-2 py-1.5 text-[0.8125rem] text-[var(--mid)]">
						There is nothing else to choose yet.
					</p>{/if}
			</Select.Content>
		</Select.Root>
	{:else}
		<Popover.Root bind:open>
			<Popover.Trigger
				id={name}
				type="button"
				aria-labelledby={named}
				aria-describedby={described}
				class="flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-sm shadow-xs"
			>
				<span class="truncate {unset ? 'text-[var(--mid)]' : 'text-foreground'}"
					>{text || empty || 'Choose'}</span
				>
				<ChevronDown aria-hidden="true" class="size-4 shrink-0 opacity-50" />
			</Popover.Trigger>
			<Popover.Content class="w-(--bits-popover-anchor-width) min-w-64 p-0" align="end">
				<Command.Root
					filter={(_, typed, [name] = ['']) => Number(hasWords(name, typed))}
					value={current ? `${text} ${current}` : undefined}
				>
					<Command.Input aria-label="Search {label.toLowerCase()}" placeholder="Search…" />
					<Command.List>
						<Command.Empty>No match</Command.Empty>
						{#each all as option (option.value)}
							<Command.Item
								value={`${option.label} ${option.value}`}
								keywords={[option.label]}
								onSelect={() => pick(option.value)}
							>
								<span class="min-w-0 flex-1 {option.value ? '' : 'text-[var(--mid)]'}"
									>{option.label}</span
								>
								{#if option.value === current}<Check aria-label="Chosen" class="size-4" />{/if}
							</Command.Item>
						{/each}
					</Command.List>
				</Command.Root>
			</Popover.Content>
		</Popover.Root>
	{/if}
	{#if hint}<p id="{name}-hint" class="text-xs text-[var(--mid)]">{hint}</p>{/if}
</div>
