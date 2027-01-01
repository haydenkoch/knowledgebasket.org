import { beforeEach, expect, it, vi } from 'vitest';

// A failed acceptance shows the invitee why only when the reason is a known invite
// state. Anything else (a database error carries its SQL and parameters) is logged
// redacted and the invitee sees a generic message.

const accept = vi.hoisted(() => vi.fn());
const captured = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/db', () => ({ db: {} }));
vi.mock('$lib/server/observability', () => ({ captureServerError: captured }));
vi.mock('$lib/server/organization-access', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/organization-access')>()),
	acceptOrganizationInvite: accept
}));

const { actions } = await import('../src/routes/org-invites/[token]/+page.server');
const { InviteError } = await import('$lib/server/organization-access');

const event = () =>
	({
		locals: { user: { id: 'u1', email: 'invitee@example.com' } },
		params: { token: 'secret-token' }
	}) as never;

beforeEach(() => {
	accept.mockReset();
	captured.mockReset();
});

it('shows a known invite reason', async () => {
	accept.mockRejectedValue(new InviteError('Invite has expired'));
	const result = (await actions.accept(event())) as { status: number; data: { error: string } };
	expect(result.status).toBe(400);
	expect(result.data.error).toBe('Invite has expired.');
	expect(captured).not.toHaveBeenCalled();
});

it('never shows a database error to the invitee', async () => {
	const failure = new Error(
		'Failed query: update "organization_invites" set "accepted_at" = $1 params: invitee@example.com,secret-token'
	);
	accept.mockRejectedValue(failure);
	const result = (await actions.accept(event())) as { status: number; data: { error: string } };
	expect(result.status).toBe(500);
	expect(result.data.error).toBe('This invite could not be accepted. Please try again.');
	expect(JSON.stringify(result)).not.toMatch(/organization_invites|secret-token|@example/);
	expect(captured).toHaveBeenCalledWith('org_invite_accept_failed', failure);
});
