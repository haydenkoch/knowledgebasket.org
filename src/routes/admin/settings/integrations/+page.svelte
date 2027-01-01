<script lang="ts">
	import AdminPageHeader from '$lib/components/organisms/admin/AdminPageHeader.svelte';
	import Disclosure from '$lib/components/organisms/admin/Disclosure.svelte';
	import StatusBadge from '$lib/components/organisms/admin/StatusBadge.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Connected services | KB Admin</title></svelte:head>

{#snippet service(title: string, purpose: string, ready: boolean)}
	<div class="flex items-center justify-between gap-4">
		<div class="min-w-0">
			<h2 class="text-sm font-semibold">{title}</h2>
			<p class="text-[0.8125rem] text-[var(--mid)]">{purpose}</p>
		</div>
		<span class="shrink-0"
			><StatusBadge label={ready ? 'Set up' : 'Not set up'} tone={ready ? 'good' : 'none'} /></span
		>
	</div>
{/snippet}

<div class="max-w-4xl pb-8">
	<AdminPageHeader title="Connected services" />
	<div class="divide-y border-y">
		<section class="py-3">
			{@render service('Maps', 'Finds addresses and shows places on a map', data.mapboxConfigured)}
		</section>
		<section class="py-3">
			{@render service(
				'Email',
				data.emailFrom
					? `Sends sign-in and account messages from ${data.emailFrom}`
					: 'Sends sign-in and account messages',
				data.emailConfigured
			)}
		</section>
		<section class="py-3">
			{@render service(
				'Visitor statistics',
				'Counts visits, only for people who accept analytics cookies',
				data.posthogConfigured
			)}
		</section>
	</div>
	<p class="mt-3 text-sm text-[var(--mid)]">To change a connection, ask the site maintainer.</p>

	<div class="mt-3">
		<Disclosure title="Technical details">
			<dl class="space-y-3 text-sm wrap-anywhere [&_dd]:text-[var(--mid)] [&_dt]:font-medium">
				<div>
					<dt>Services</dt>
					<dd>Maps use Mapbox, email uses Cloudflare Email Service, statistics use PostHog.</dd>
				</div>
				<div>
					<dt>Statistics host</dt>
					<dd>{data.posthogHost}</dd>
				</div>
				<div>
					<dt>Statistics settings</dt>
					<dd>
						{#if data.posthogConfigured}
							<code>PUBLIC_POSTHOG_KEY</code> and <code>PUBLIC_POSTHOG_HOST</code> in the runtime environment
						{:else}
							Add <code>PUBLIC_POSTHOG_KEY</code> in production to turn statistics on
						{/if}
					</dd>
				</div>
				<div>
					<dt>What statistics send</dt>
					{#each data.posthogGuards as line (line)}<dd>{line}</dd>{/each}
				</div>
				<div>
					<dt>About signed-in people</dt>
					<dd>{data.posthogIdentifiedPersonProperties.join(', ')}</dd>
				</div>
				<div>
					<dt>Marketing signals</dt>
					<dd>{data.posthogMarketingSignals.join(', ')}</dd>
				</div>
				<div>
					<dt>Developer notes</dt>
					<dd><code>docs/ANALYTICS_AND_MARKETING.md</code></dd>
				</div>
			</dl>
			<h3 class="mt-4 text-sm font-semibold">Recorded events</h3>
			<ul class="divide-y">
				{#each data.posthogEventCatalog as entry (entry.name)}
					<li class="py-2 text-sm wrap-anywhere">
						<p class="font-medium">{entry.name}</p>
						<p class="text-[var(--mid)]">{entry.description}</p>
						<p class="text-xs text-[var(--mid)]">Sends {entry.properties.join(', ')}</p>
						{#if entry.notes}<p class="text-xs text-[var(--mid)]">{entry.notes}</p>{/if}
					</li>
				{/each}
			</ul>
		</Disclosure>
	</div>
</div>
