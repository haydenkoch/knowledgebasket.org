<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLInputAttributes } from 'svelte/elements';
	import Check from '@lucide/svelte/icons/check';

	/** One box to tick, with its words. A real checkbox, so forms and required ticks just work. */
	let {
		children,
		...rest
	}: { children: Snippet } & Pick<
		HTMLInputAttributes,
		'name' | 'value' | 'checked' | 'required' | 'onchange'
	> = $props();
</script>

<label class="flex min-h-8 items-start gap-2 py-1.5 text-sm">
	<span class="relative mt-0.5 size-4 shrink-0">
		<input
			type="checkbox"
			class="peer block size-4 appearance-none rounded-[4px] border border-input bg-white shadow-xs outline-none checked:border-primary checked:bg-primary focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
			{...rest}
		/>
		<Check
			aria-hidden="true"
			class="pointer-events-none absolute inset-px hidden size-3.5 text-white peer-checked:block"
		/>
	</span>
	<span class="min-w-0">{@render children()}</span>
</label>
