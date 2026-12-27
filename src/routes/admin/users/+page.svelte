<script lang="ts">
	import { lostText } from '$lib/components/organisms/admin/editor-support';
	import { enhance } from '$app/forms';
	import { toast } from 'svelte-sonner';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import { initials, shortDate, timeAgo } from '$lib/admin/labels';
	import ListToolbar from '$lib/components/organisms/admin/ListToolbar.svelte';
	import OptionField from '$lib/components/organisms/admin/OptionField.svelte';
	import Pager from '$lib/components/organisms/admin/Pager.svelte';
	import StatusBadge from '$lib/components/organisms/admin/StatusBadge.svelte';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import * as Avatar from '$lib/components/ui/avatar/index.js';
	import { Button, buttonVariants } from '$lib/components/ui/button/index.js';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	type Person = (typeof data.users)[number];
	type Task = 'setRole' | 'sendPasswordReset' | 'revokeSessions' | 'ban' | 'unban';

	const roles: Record<string, { name: string; can: string }> = {
		contributor: { name: 'Contributor', can: 'send in listings for review' },
		moderator: { name: 'Moderator', can: 'review and publish listings and arrange the homepage' },
		admin: { name: 'Admin', can: 'change all listings, people and settings' }
	};
	const roleOf = (person: Person) => person.role ?? 'contributor';
	const roleName = (role: string) => roles[role]?.name ?? role;
	const seen = (person: Person) =>
		person.lastSeen ? `Seen ${timeAgo(person.lastSeen).toLowerCase()}` : 'No recent sign-in';

	let asking = $state.raw<{ task: Task; person: Person; role: string } | null>(null);
	let open = $state(false);
	let working = $state(false);
	let problem = $state('');

	function ask(task: Task, person: Person, role = '') {
		if (task === 'setRole' && role === roleOf(person)) return;
		asking = { task, person, role };
		problem = '';
		open = true;
	}
	const question = $derived.by(() => {
		if (!asking) return { title: '', body: '', confirm: '', done: '' };
		const { task, person, role } = asking;
		const who = person.name || person.email;
		return {
			setRole: {
				title: `Make ${who} ${role === 'admin' ? 'an' : 'a'} ${roleName(role).toLowerCase()}?`,
				body: `From now on they can ${roles[role]?.can}. They are ${roleOf(person) === 'admin' ? 'an' : 'a'} ${roleName(roleOf(person)).toLowerCase()} today.`,
				confirm: 'Change role',
				done: `${who} is now ${role === 'admin' ? 'an' : 'a'} ${roleName(role).toLowerCase()}`
			},
			sendPasswordReset: {
				title: `Send ${who} a password reset?`,
				body: `We email ${person.email} a link to set a new password.`,
				confirm: 'Send email',
				done: `Password reset sent to ${person.email}`
			},
			revokeSessions: {
				title: `Sign ${who} out everywhere?`,
				body: 'They are signed out on every device and can sign in again.',
				confirm: 'Sign out',
				done: `${who} is signed out everywhere`
			},
			ban: {
				title: `Disable the account of ${who}?`,
				body: 'They are signed out and cannot sign in for the time you choose. Their listings and data stay. To have their data deleted, they first delete the account themselves, under Privacy & data in their account.',
				confirm: 'Disable account',
				done: `The account of ${who} is disabled`
			},
			unban: {
				title: `Restore access for ${who}?`,
				body: `They can sign in again right away.${person.banReason && person.banReason !== 'No reason' ? ` The account was disabled for this reason: ${person.banReason}` : ''}`,
				confirm: 'Restore access',
				done: `${who} can sign in again`
			}
		}[task];
	});
</script>

{#snippet standing(person: (typeof data.users)[number], unverified = 'Email not verified')}
	{#if person.banned}
		<StatusBadge
			tone="bad"
			label={person.banExpires ? `Disabled until ${shortDate(person.banExpires)}` : 'Disabled'}
		/>
	{:else if !person.emailVerified}
		<StatusBadge tone="warn" label={unverified} />
	{/if}
{/snippet}

<svelte:head><title>Users | KB Admin</title></svelte:head>

<div class="space-y-3 pt-0 pb-8">
	<ListToolbar title="Users" count={data.total} search={data.search} searchLabel="Search users">
		{#snippet actions()}
			<Popover.Root>
				<Popover.Trigger class={buttonVariants({ size: 'sm', variant: 'outline' })}
					>How to add staff</Popover.Trigger
				>
				<Popover.Content align="end" class="w-80 space-y-2 text-sm">
					<p>Ask new staff to sign up. Then find them here and choose their role.</p>
					<p>To invite someone to an organization, ask its owner to use the Team page.</p>
				</Popover.Content>
			</Popover.Root>
		{/snippet}
	</ListToolbar>
	{#if form?.error && !open}
		<p role="alert" class="text-sm text-destructive">{form.error}</p>
	{/if}

	<ul class="divide-y {data.users.length ? 'border-y' : ''}">
		{#each data.users as person (person.id)}
			{@const self = person.id === data.currentAdminId}
			<li class="flex min-h-14 items-center gap-3 py-2 text-sm">
				<Avatar.Root class="size-9">
					{#if person.image}<Avatar.Image src={person.image} alt="" />{/if}
					<Avatar.Fallback class="text-[0.8125rem] font-medium">{initials(person)}</Avatar.Fallback>
				</Avatar.Root>
				<div class="min-w-0 flex-1">
					<h2 class="truncate text-sm font-medium text-[var(--dark)]">
						{person.name || person.email}{#if self}<span
								class="ml-1.5 font-normal text-[var(--mid)]">You</span
							>{/if}
					</h2>
					<p class="flex items-center gap-2 text-[0.8125rem] text-[var(--mid)]">
						<span class="contents sm:hidden">{@render standing(person, 'Not verified')}</span>
						<span class="truncate">{person.email}</span>
					</p>
				</div>
				<div class="flex shrink-0 items-center text-[0.8125rem] text-[var(--mid)] sm:gap-4">
					<span class="hidden sm:contents">{@render standing(person)}</span>
					<div class="sm:w-32">
						{#if self}
							<span class="flex h-8 items-center px-2 text-sm text-[var(--dark)]"
								>{roleName(roleOf(person))}</span
							>
						{:else}
							<DropdownMenu.Root>
								<DropdownMenu.Trigger
									aria-label="Role of {person.name || person.email}, {roleName(roleOf(person))}"
									class="flex h-8 items-center gap-1 rounded-md px-2 text-sm text-[var(--dark)] hover:bg-accent"
									>{roleName(roleOf(person))}<ChevronDown
										aria-hidden="true"
										class="size-3.5 text-[var(--mid)]"
									/></DropdownMenu.Trigger
								>
								<DropdownMenu.Content align="start" class="w-64">
									<DropdownMenu.RadioGroup
										value={roleOf(person)}
										onValueChange={(role) => ask('setRole', person, role)}
									>
										{#each Object.entries(roles) as [role, { name, can }] (role)}
											<DropdownMenu.RadioItem value={role}
												><span
													>{name}<span class="block text-[0.8125rem] text-[var(--mid)]"
														>Can {can}</span
													></span
												></DropdownMenu.RadioItem
											>
										{/each}
									</DropdownMenu.RadioGroup>
								</DropdownMenu.Content>
							</DropdownMenu.Root>
						{/if}
					</div>
					<span class="max-lg:hidden lg:w-28">{seen(person)}</span>
				</div>
				<DropdownMenu.Root>
					<DropdownMenu.Trigger
						aria-label="More actions for {person.name || person.email}"
						class={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}
						><Ellipsis class="size-4" /></DropdownMenu.Trigger
					>
					<DropdownMenu.Content align="end" class="w-60">
						<DropdownMenu.Item onSelect={() => ask('sendPasswordReset', person)}
							>Send password reset…</DropdownMenu.Item
						>
						<DropdownMenu.Item disabled={self} onSelect={() => ask('revokeSessions', person)}
							>Sign out everywhere…</DropdownMenu.Item
						>
						{#if person.banned}
							<DropdownMenu.Item onSelect={() => ask('unban', person)}
								>Restore access…</DropdownMenu.Item
							>
						{:else}
							<DropdownMenu.Item disabled={self} onSelect={() => ask('ban', person)}
								>Disable account…</DropdownMenu.Item
							>
						{/if}
						<DropdownMenu.Separator />
						<p class="px-2 py-1.5 text-xs wrap-anywhere text-[var(--mid)]">
							{#if person.banned && person.banReason}Disabled for: {person.banReason}<br />{/if}
							{#if person.banned && !person.emailVerified}Email not verified<br />{/if}
							<span class="lg:hidden">{seen(person)}<br /></span>
							Joined {shortDate(person.createdAt)}<br />Updated {shortDate(person.updatedAt)}
						</p>
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			</li>
		{:else}
			<li class="py-10 text-center text-sm text-[var(--mid)]">
				No users found. <a class="font-medium text-link" href="/admin/users">Show all users</a>
			</li>
		{/each}
	</ul>
	<Pager total={data.total} current={data.page} pageSize={data.pageSize} />
</div>

<AlertDialog.Root bind:open>
	<AlertDialog.Content busy={working}>
		{#if asking}
			<form
				method="POST"
				action="?/{asking.task}"
				class="grid gap-4"
				use:enhance={({ cancel }) => {
					if (working) return cancel();
					working = true;
					problem = '';
					return async ({ result, update }) => {
						try {
							if (result.type === 'success') {
								const { done } = question;
								await update();
								open = false;
								toast.success(done);
							} else if (result.type === 'failure') {
								problem = String(result.data?.error ?? 'That did not work. Try again.');
							} else if (result.type === 'error') {
								problem = lostText(result);
							} else await update();
						} finally {
							// Not before the page is up to date, or the question could be sent twice.
							working = false;
						}
					};
				}}
			>
				<AlertDialog.Header>
					<AlertDialog.Title>{question.title}</AlertDialog.Title>
					<AlertDialog.Description>{question.body}</AlertDialog.Description>
				</AlertDialog.Header>
				{#if asking.task === 'sendPasswordReset'}
					<input type="hidden" name="email" value={asking.person.email} />
				{:else}
					<input type="hidden" name="userId" value={asking.person.id} />
				{/if}
				{#if asking.task === 'setRole'}
					<input type="hidden" name="role" value={asking.role} />
				{:else if asking.task === 'ban'}
					<OptionField
						name="banDuration"
						label="For how long"
						empty="Until someone restores it"
						options={[
							{ value: '86400', label: '1 day' },
							{ value: '604800', label: '7 days' },
							{ value: '2592000', label: '30 days' }
						]}
					/>
					<div class="space-y-1">
						<Label for="ban-reason">Reason, shown to staff (optional)</Label>
						<Input id="ban-reason" name="banReason" />
					</div>
				{/if}
				{#if problem}<p role="alert" class="text-sm text-destructive">{problem}</p>{/if}
				<AlertDialog.Footer>
					<AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
					<Button
						type="submit"
						aria-disabled={working}
						variant={asking.task === 'ban' ? 'destructive' : 'default'}>{question.confirm}</Button
					>
				</AlertDialog.Footer>
			</form>
		{/if}
	</AlertDialog.Content>
</AlertDialog.Root>
