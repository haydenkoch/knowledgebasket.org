<script lang="ts">
	import * as Card from '$lib/components/ui/card/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import Copy from '@lucide/svelte/icons/copy';
	import Check from '@lucide/svelte/icons/check';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import ExternalLink from '@lucide/svelte/icons/external-link';

	let { data, form } = $props();
	let copied = $state(false);
	let asking = $state(false);

	async function copyFeed() {
		try {
			await navigator.clipboard.writeText(data.feedUrl);
			copied = true;
			setTimeout(() => (copied = false), 1800);
		} catch {
			/* noop */
		}
	}
</script>

<Card.Root>
	<Card.Content class="space-y-8">
		<div class="space-y-2">
			<label class="text-sm font-medium" for="feedUrl">Subscription URL</label>
			<div class="flex flex-col gap-2 sm:flex-row">
				<Input id="feedUrl" readonly value={data.feedUrl} class="" />
				<div class="flex gap-2">
					<Button type="button" variant="outline" onclick={copyFeed}>
						{#if copied}
							<Check class="size-4" />
							Copied
						{:else}
							<Copy class="size-4" />
							Copy
						{/if}
					</Button>
					<Button href={data.feedUrl} target="_blank" rel="noopener" variant="outline">
						<ExternalLink class="size-4" />
						Open
					</Button>
				</div>
			</div>
		</div>

		<div>
			<h2 class="font-serif text-xl leading-snug font-semibold text-[var(--navy)]">
				How to subscribe
			</h2>
			<ol class="mt-3 list-decimal space-y-2 pl-5 text-base">
				<li>Copy the URL above.</li>
				<li>In Google, Apple or Outlook Calendar, choose the option to add a calendar by URL.</li>
				<li>Paste the URL. New events appear on their own after that.</li>
			</ol>
		</div>

		<div>
			<h2 class="font-serif text-xl leading-snug font-semibold text-[var(--navy)]">
				Replace this URL
			</h2>
			<p class="mt-2 text-base text-[var(--mid)]">
				Anyone with the URL can see this calendar. If it was shared by mistake, make a new one. The
				old one stops working right away.
			</p>
		</div>
		<form method="POST" action="?/rotateToken" id="rotate-token">
			<Button type="button" variant="outline" onclick={() => (asking = true)}>
				<RefreshCw class="size-4" />
				Make a new URL
			</Button>
		</form>
		{#if form?.success}
			<p role="status" class="text-sm text-foreground">
				New feed URL made. The old one has stopped working: copy the URL above into your calendar
				app again.
			</p>
		{/if}
	</Card.Content>
</Card.Root>

<AlertDialog.Root bind:open={asking}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Make a new feed URL?</AlertDialog.Title>
			<AlertDialog.Description>
				The old URL stops working right away. Every calendar app that uses it stops updating until
				you paste in the new one.
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Keep current URL</AlertDialog.Cancel>
			<AlertDialog.Action type="submit" form="rotate-token">Make new URL</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
