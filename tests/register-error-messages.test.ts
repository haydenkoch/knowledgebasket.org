import { APIError } from 'better-auth/api';
import { beforeEach, expect, it, vi } from 'vitest';

const signUpEmail = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/auth', () => ({ auth: { api: { signUpEmail } }, googleAuthEnabled: false }));
vi.mock('$lib/server/email', () => ({ emailDeliveryConfigured: () => true }));

import { actions } from '../src/routes/auth/register/+page.server';

async function register(code: string, message: string) {
	signUpEmail.mockRejectedValueOnce(new APIError('BAD_REQUEST', { code, message }));
	const body = new FormData();
	for (const [name, value] of Object.entries({
		name: 'River',
		email: 'river@example.test',
		password: 'long-enough-1',
		confirmPassword: 'long-enough-1'
	}))
		body.set(name, value);
	const result = await actions.signUp({
		request: new Request('http://localhost/auth/register', { method: 'POST', body }),
		locals: {},
		getClientAddress: () => '203.0.113.77'
	} as never);
	return (result as { data: { errors?: { email?: string }; message?: string } }).data;
}

beforeEach(() => signUpEmail.mockReset());

it('says what is wrong with the address instead of always "already exists"', async () => {
	expect((await register('INVALID_EMAIL', 'Invalid email')).errors?.email).toBe(
		'Please enter a valid email address.'
	);
	expect(
		(
			await register(
				'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL',
				'User already exists. Use another email.'
			)
		).errors?.email
	).toBe('An account with this email already exists.');
	expect((await register('FAILED_TO_CREATE_USER', 'Could not send the email')).message).toBe(
		'Could not send the email'
	);
});
