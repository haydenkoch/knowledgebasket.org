<script lang="ts">
	import { enhance } from '$app/forms';
	import * as Card from '$lib/components/ui/card/index.js';
	import * as Table from '$lib/components/ui/table/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';

	let { data, form }: import('./$types').PageProps = $props();
</script>

<svelte:head>
	<title>Taxonomies | KB Admin</title>
</svelte:head>

{#snippet remove(action: string, id: string, label: string)}
	<AlertDialog.Root>
		<AlertDialog.Trigger
			class="inline-flex h-8 items-center rounded border border-red-200 px-2 text-sm text-red-700 hover:bg-red-50"
		>
			Delete
		</AlertDialog.Trigger>
		<AlertDialog.Content>
			<AlertDialog.Header>
				<AlertDialog.Title>Remove “{label}”?</AlertDialog.Title>
				<AlertDialog.Description>Existing listings keep this value.</AlertDialog.Description>
			</AlertDialog.Header>
			<AlertDialog.Footer>
				<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
				<form method="POST" {action} use:enhance>
					<input type="hidden" name="id" value={id} />
					<AlertDialog.Action type="submit">Delete</AlertDialog.Action>
				</form>
			</AlertDialog.Footer>
		</AlertDialog.Content>
	</AlertDialog.Root>
{/snippet}

<div class="space-y-6">
	<h1 class="text-2xl font-bold">Taxonomies</h1>
	<p class="text-muted-foreground">
		Add choices to public submissions and staff editors. Built-in choices stay available.
	</p>
	{#if form?.error}<p role="alert" class="text-destructive">{form.error}</p>{/if}

	<Card.Root>
		<Card.Header>
			<Card.Title>Listing choices</Card.Title>
			<Card.Description>Regions apply to Events, Funding, Jobs and Red Pages.</Card.Description>
			<form
				method="POST"
				action="?/createOption"
				use:enhance
				class="flex flex-wrap items-end gap-2"
			>
				<label class="sr-only" for="new-field">Field</label>
				<select
					name="key"
					id="new-field"
					required
					class="h-9 max-w-full rounded-md border border-input bg-background px-3 text-sm"
				>
					<option value="">Choose field…</option>
					{#each Object.entries(data.optionLabels) as [key, label] (key)}
						<option value={key}>{label}</option>
					{/each}
				</select>
				<label class="sr-only" for="new-choice">New choice</label>
				<Input id="new-choice" name="value" placeholder="New choice" class="w-52" required />
				<Button type="submit">Add choice</Button>
			</form>
		</Card.Header>
		{#if data.options.length}
			<Card.Content>
				<Table.Root>
					<Table.Header>
						<Table.Row>
							<Table.Head>Field</Table.Head>
							<Table.Head>Choice</Table.Head>
							<Table.Head class="w-[100px]">Actions</Table.Head>
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each data.options as option (option.id)}
							<Table.Row>
								<Table.Cell>{data.optionLabels[option.key] ?? option.key}</Table.Cell>
								<Table.Cell
									>{option.label}{#if option.value !== option.label}
										({option.value}){/if}</Table.Cell
								>
								<Table.Cell>{@render remove('?/deleteOption', option.id, option.label)}</Table.Cell>
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>
			</Card.Content>
		{/if}
	</Card.Root>

	<Card.Root>
		<Card.Header>
			<Card.Title>Event types</Card.Title>
			<form method="POST" action="?/createTag" use:enhance class="flex flex-wrap items-end gap-2">
				<label class="sr-only" for="new-tag-label">New event type</label>
				<Input id="new-tag-label" name="label" placeholder="New event type" class="w-52" required />
				<Button type="submit">Add event type</Button>
			</form>
		</Card.Header>
		{#if data.tags.length}
			<Card.Content>
				<Table.Root>
					<Table.Header>
						<Table.Row>
							<Table.Head>Label</Table.Head>
							<Table.Head class="w-[100px]">Actions</Table.Head>
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each data.tags as tag (tag.id)}
							<Table.Row>
								<Table.Cell
									>{tag.label}{#if tag.group === 'topic'}
										(saved topic, hidden from forms){/if}</Table.Cell
								>
								<Table.Cell>{@render remove('?/deleteTag', tag.id, tag.label)}</Table.Cell>
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>
			</Card.Content>
		{/if}
	</Card.Root>
</div>
