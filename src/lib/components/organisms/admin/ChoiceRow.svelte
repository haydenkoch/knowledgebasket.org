<script lang="ts">
	let {
		name,
		label,
		value,
		options,
		optional = false,
		onchange
	}: {
		name: string;
		label: string;
		value: string;
		options: readonly { value: string; label: string }[];
		/** Nothing chosen is allowed, and a choice can be cleared. */
		optional?: boolean;
		onchange?: (value: string) => void;
	} = $props();
	let current = $derived(value);
	let row: HTMLFieldSetElement;
	function choose(next: string) {
		current = next;
		onchange?.(next);
	}
</script>

<fieldset bind:this={row} data-label={label}>
	<legend class="mb-1 text-sm font-medium">{label}</legend>
	<div class="flex flex-wrap items-center gap-2">
		<div class="flex w-fit flex-wrap gap-0.5 rounded-md bg-muted p-0.5">
			{#each options as option, index (option.value)}
				<label
					class="cursor-pointer rounded px-2 py-1.5 text-sm has-checked:bg-white has-checked:font-semibold has-checked:shadow-xs has-focus-visible:outline-2 has-focus-visible:outline-ring"
				>
					<input
						id={index ? undefined : name}
						type="radio"
						{name}
						class="sr-only"
						value={option.value}
						data-text={options.find((entry) => entry.value === current)?.label}
						checked={current === option.value}
						onchange={() => choose(option.value)}
					/>{option.label}
				</label>
			{/each}
		</div>
		{#if optional && current}
			<button
				type="button"
				class="min-h-8 rounded px-1 text-sm text-[var(--mid)] hover:text-foreground"
				aria-label="Clear {label.toLowerCase()}"
				onclick={() => {
					choose('');
					row.querySelector('input')?.focus();
					row.dispatchEvent(new Event('input', { bubbles: true }));
				}}>Clear</button
			>
		{/if}
	</div>
</fieldset>
