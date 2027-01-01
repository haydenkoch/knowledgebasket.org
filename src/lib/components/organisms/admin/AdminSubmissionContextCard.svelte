<script lang="ts">
	import { formatDateTime } from '$lib/admin/labels';
	import Disclosure from './Disclosure.svelte';

	/** Who sent the listing in, and how to reach them. */
	let {
		createdAt = null,
		submitterName = null,
		submitterEmail = null,
		contactName = null,
		contactEmail = null,
		contactPhone = null
	}: {
		createdAt?: string | null;
		submitterName?: string | null;
		submitterEmail?: string | null;
		contactName?: string | null;
		contactEmail?: string | null;
		contactPhone?: string | null;
	} = $props();
	const sender = $derived(submitterName ?? submitterEmail);
	const rows = $derived(
		[
			['Received', createdAt && formatDateTime(createdAt)],
			['Sent by', submitterName],
			['Their email', submitterEmail],
			['Contact', contactName],
			['Email', contactEmail === submitterEmail ? null : contactEmail],
			['Phone', contactPhone]
		].filter((row): row is [string, string] => Boolean(row[1]))
	);
</script>

{#if sender || contactName || contactEmail || contactPhone}
	<Disclosure title={sender ? `From ${sender}` : 'Contact'}>
		<dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
			{#each rows as [label, text] (label)}
				<dt>{label}</dt>
				<dd class="wrap-anywhere text-foreground">
					{#if text.includes('@')}<a class="text-link hover:text-primary" href="mailto:{text}"
							>{text}</a
						>{:else}{text}{/if}
				</dd>
			{/each}
		</dl>
	</Disclosure>
{/if}
