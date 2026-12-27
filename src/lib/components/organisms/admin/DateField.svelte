<script lang="ts">
	import { tick, untrack } from 'svelte';
	import CalendarDays from '@lucide/svelte/icons/calendar-days';
	import { parseDate, type DateValue } from '@internationalized/date';
	import { Calendar } from '$lib/components/ui/calendar/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import {
		notifyForm,
		parseTypedDate,
		parseTypedTime,
		typedDate,
		typedTime
	} from './editor-support';

	/** A date to type or pick. Sends YYYY-MM-DD, or YYYY-MM-DDTHH:mm with a time. */
	let {
		name,
		label,
		value,
		time = false,
		allDay,
		startTime = '09:00',
		sameDay = '',
		onday,
		hint
	}: {
		name: string;
		label: string;
		value?: string | null;
		time?: boolean;
		/** Set where the time can be left out for the whole day. */
		allDay?: boolean;
		/** The time sent for a whole day. */
		startTime?: string;
		/** The day meant when only a time is typed, such as when an event ends. */
		sameDay?: string;
		onday?: (day: string, before: string) => void;
		hint?: string;
	} = $props();

	let day = $derived((value ?? '').slice(0, 10));
	/** Stored even for a whole day, when nobody chose it. */
	const storedTime = $derived((value ?? '').slice(11, 16));
	let clock = $derived(untrack(() => allDay) ? '' : storedTime);
	let dayText = $derived(day ? typedDate(day) : '');
	let clockText = $derived(clock ? typedTime(clock) : '');
	let open = $state(false);
	let calendar = $state<HTMLElement | null>(null);
	let input: HTMLInputElement;
	let dayField = $state<HTMLInputElement | null>(null);
	let clockField = $state<HTMLInputElement | null>(null);
	/** A day that still needs its time. Nobody should publish one they did not choose. */
	const untimed = $derived(time && !allDay && !!day && !clock);
	const sent = $derived(
		day && time && !untimed ? `${day}T${clock || storedTime || startTime}` : day
	);
	$effect(() => {
		if (!clockText.trim())
			clockField?.setCustomValidity(
				untimed
					? `Add a time such as 10:00 AM${allDay === false ? ', or turn on All day' : ''}.`
					: ''
			);
	});
	/** What is in the boxes before it is read as a date, so Save wakes up while someone types. */
	const typing = $derived(
		dayText !== (day ? typedDate(day) : '') || clockText !== (clock ? typedTime(clock) : '')
			? `${dayText} ${clockText}`.trim()
			: undefined
	);
	const parsed = (text: string) => {
		try {
			return text ? parseDate(text) : undefined;
		} catch {
			return undefined;
		}
	};
	const picked = $derived(parsed(day));

	function readDay() {
		const typed = parseTypedDate(dayText);
		dayField?.setCustomValidity(dayText.trim() && !typed ? 'Type a date such as Dec 3, 2026.' : '');
		if (dayText.trim() && !typed) return;
		setDay(typed ?? '');
	}
	function setDay(next: string) {
		if (next === day) {
			dayText = next ? typedDate(next) : '';
			return void notifyForm(input);
		}
		if (!next) clock = '';
		const before = day;
		day = next;
		onday?.(next, before);
		void notifyForm(input);
	}
	/** Keep the same distance from another date that just moved. */
	export function follow(from: string, to: string) {
		const [old, now, own] = [parsed(from), parsed(to), parsed(day)];
		if (old && now && own) setDay(own.add({ days: now.compare(old) }).toString());
	}
	/** Typing replaces the time, even one that was filled in as the box took focus. */
	let entering = false;
	async function enterClock() {
		entering = true;
		await tick();
		clockField?.select();
	}
	function clickClock() {
		if (entering && clockField?.selectionStart === clockField?.selectionEnd) clockField?.select();
		entering = false;
	}
	function readClock() {
		const typed = parseTypedTime(clockText);
		if (clockText.trim())
			clockField?.setCustomValidity(typed ? '' : 'Type a time such as 10:00 AM.');
		if (clockText.trim() && !typed) return;
		const next = typed ?? '';
		if (next === clock) {
			clockText = next ? typedTime(next) : '';
			return void notifyForm(input);
		}
		clock = next;
		if (next && !day) day = sameDay;
		void notifyForm(input);
	}
</script>

<div data-label={label} class="min-w-0 space-y-1">
	<Label for={name}>{label}</Label>
	<input
		bind:this={input}
		type="hidden"
		{name}
		value={sent}
		data-typing={typing}
		data-text={day
			? [typedDate(day), time && clock && !allDay ? typedTime(clock) : ''].join(' ').trim()
			: ''}
	/>
	<div class="flex gap-2">
		<div class="relative min-w-0 flex-1">
			<Input
				id={name}
				bind:ref={dayField}
				bind:value={dayText}
				autocomplete="off"
				placeholder="Add a date"
				class="pr-9"
				aria-describedby={hint ? name + '-hint' : undefined}
				onchange={readDay}
			/>
			<Popover.Root bind:open>
				<Popover.Trigger
					type="button"
					aria-label="Choose {label.toLowerCase()}"
					class="absolute top-0.5 right-0.5 grid size-8 place-items-center rounded text-[var(--mid)] hover:text-foreground"
					><CalendarDays class="size-4" /></Popover.Trigger
				>
				<Popover.Content
					bind:ref={calendar}
					class="w-auto p-0"
					align="end"
					onOpenAutoFocus={(event) => {
						// Start on the day itself, not on the arrow for the month before.
						event.preventDefault();
						requestAnimationFrame(() =>
							calendar?.querySelector<HTMLElement>('[data-bits-day][tabindex="0"]')?.focus()
						);
					}}
					onCloseAutoFocus={(event) => {
						if (!untimed || !clockField) return;
						event.preventDefault();
						clockField.focus();
					}}
				>
					<Calendar
						type="single"
						captionLayout="dropdown"
						value={picked}
						placeholder={picked ?? parsed(sameDay)}
						onValueChange={(next: DateValue | undefined) => {
							open = false;
							dayField?.setCustomValidity('');
							setDay(next?.toString() ?? '');
						}}
					/>
				</Popover.Content>
			</Popover.Root>
		</div>
		{#if time && !allDay}
			<Input
				id="{name}-time"
				bind:ref={clockField}
				bind:value={clockText}
				autocomplete="off"
				aria-label="{label} time"
				placeholder="Time"
				disabled={!dayText.trim() && !sameDay}
				class="w-28 shrink-0 md:w-24"
				onfocus={enterClock}
				onclick={clickClock}
				onchange={readClock}
			/>
		{/if}
	</div>
	{#if hint}<p id="{name}-hint" class="text-xs text-[var(--mid)]">{hint}</p>{/if}
</div>
