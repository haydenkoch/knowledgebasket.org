<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { Button } from '$lib/components/ui/button/index.js';
	import Copy from '@lucide/svelte/icons/copy';

	/** Stored data for a developer. Only inside a "Technical details" Disclosure. */
	let { label, data }: { label: string; data: unknown } = $props();
	const text = $derived(JSON.stringify(data ?? null, null, 2));

	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			toast.success('Copied');
		} catch {
			toast.error('Could not copy. Select the text and copy it instead.');
		}
	}
</script>

{#if text !== 'null' && text !== '{}' && text !== '[]'}
	<div>
		<div class="flex items-center justify-between">
			<p class="text-[0.8125rem] font-medium">{label}</p>
			<Button
				type="button"
				variant="ghost"
				size="icon-sm"
				onclick={copy}
				aria-label="Copy {label.toLowerCase()}"
				title="Copy"><Copy class="size-3.5" /></Button
			>
		</div>
		<!-- Long data scrolls, so it can take focus. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<pre
			tabindex="0"
			class="max-h-72 overflow-auto rounded-md bg-[var(--color-granite-50)] p-3 text-xs leading-5 text-[var(--mid)]">{text}</pre>
	</div>
{/if}
