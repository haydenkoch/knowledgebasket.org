<script lang="ts">
	import * as Card from '$lib/components/ui/card/index.js';
	import * as Field from '$lib/components/ui/field/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { statusLabel } from '$lib/admin/labels';

	let { data, form } = $props();
</script>

<div class="grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
	<Card.Root>
		<Card.Header>
			<Card.Title>Submit resource</Card.Title>
			<Card.Description
				>Resources submitted from a workspace stay pending until review.</Card.Description
			>
		</Card.Header>
		<Card.Content>
			<form method="POST" action="?/create" class="space-y-4">
				<Field.Field>
					<Field.Label for="title">Title</Field.Label>
					<Field.Content><Input id="title" name="title" required /></Field.Content>
				</Field.Field>
				<Field.Field>
					<Field.Label for="resourceType">Resource type</Field.Label>
					<Field.Content
						><Input
							id="resourceType"
							name="resourceType"
							placeholder="guide, toolkit, report…"
						/></Field.Content
					>
				</Field.Field>
				<Field.Field>
					<Field.Label for="description">Description</Field.Label>
					<Field.Content><Textarea id="description" name="description" rows={4} /></Field.Content>
				</Field.Field>
				<Field.Field>
					<Field.Label for="externalUrl">External URL</Field.Label>
					<Field.Content
						><Input id="externalUrl" name="externalUrl" required type="url" /></Field.Content
					>
				</Field.Field>

				{#if form?.error}
					<p class="text-sm text-destructive" role="alert">{form.error}</p>
				{/if}
				<Button type="submit">Submit resource for review</Button>
			</form>
		</Card.Content>
	</Card.Root>

	<Card.Root>
		<Card.Header>
			<Card.Title>Organization resources</Card.Title>
		</Card.Header>
		<Card.Content class="divide-y divide-border">
			{#if data.resources.length === 0}
				<p class="text-sm text-muted-foreground">No organization-linked resources yet.</p>
			{:else}
				{#each data.resources as resource (resource.id)}
					<div class="py-3 first:pt-0 last:pb-0">
						<p class="font-medium">{resource.title}</p>
						<p class="text-sm text-muted-foreground">
							{statusLabel[resource.status ?? 'draft'] ?? resource.status}
						</p>
					</div>
				{/each}
			{/if}
		</Card.Content>
	</Card.Root>
</div>
