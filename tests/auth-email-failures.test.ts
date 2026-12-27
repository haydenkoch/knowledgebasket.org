import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import postgres from 'postgres';
import { randomUUID } from 'node:crypto';

// Better Auth reports success for sign-up and password reset even when the mail
// failed. Only some addresses get a mail, so a per-request failure message would
// reveal which addresses have accounts. The failure is logged without the address,
// every address gets the same answer, and "mail is not set up at all" (true for every
// address) is said plainly.

const mail = vi.hoisted(() => ({ failing: false, configured: true, sent: [] as string[] }));

vi.mock('$app/server', () => ({ getRequestEvent: () => undefined }));
vi.mock('$lib/server/email', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/email')>()),
	emailDeliveryConfigured: () => mail.configured,
	sendMail: async (message: { to: string }) => {
		if (mail.failing) throw new Error(`550 mailbox unavailable for ${message.to}`);
		mail.sent.push(message.to);
	}
}));

const { auth } = await import('$lib/server/auth');
const forgot = await import('../src/routes/auth/forgot-password/+page.server');
const register = await import('../src/routes/auth/register/+page.server');
const verify = await import('../src/routes/auth/verify-email/+page.server');

const sql = postgres(process.env.DATABASE_URL ?? 'postgres://kb:kbdev@localhost:5432/kb');
const tag = randomUUID().slice(0, 8);
const existing = `mailfail-existing-${tag}@example.com`;
const unknown = `mailfail-unknown-${tag}@example.com`;
let logged: string[] = [];

function actionEvent(path: string, fields: Record<string, string>) {
	const url = new URL(`http://localhost${path}`);
	return {
		url,
		locals: {},
		getClientAddress: () =>
			`10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
		request: new Request(url, { method: 'POST', body: new URLSearchParams(fields) })
	} as never;
}

async function outcome(run: () => unknown) {
	try {
		return await run();
	} catch (thrown) {
		return thrown;
	}
}

beforeEach(() => {
	mail.failing = false;
	mail.configured = true;
	mail.sent.length = 0;
	logged = [];
	for (const method of ['log', 'info', 'warn', 'error'] as const)
		vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
			logged.push(
				args.map((arg) => (arg instanceof Error ? `${arg.message}` : String(arg))).join(' ')
			);
		});
});

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
	await sql`delete from "user" where email like ${`mailfail-%-${tag}@example.com`}`;
	await sql.end({ timeout: 5 });
});

describe('auth mail that fails to send', () => {
	it('sign-up still succeeds (Better Auth swallows it) and the log names no address', async () => {
		mail.failing = true;
		const result = await auth.api.signUpEmail({
			body: { email: existing, password: 'mailfailpass123', name: 'Mail Fail' }
		});
		expect(result.user.email).toBe(existing);
		expect(logged).toContain('[auth] Could not send the verification email (Error).');
		expect(logged.join('\n')).not.toContain('mailfail-');
	});

	it('password reset answers the same for an account whose mail failed and for no account', async () => {
		mail.failing = true;
		const known = await forgot.actions.requestReset(
			actionEvent('/auth/forgot-password', { email: existing })
		);
		const none = await forgot.actions.requestReset(
			actionEvent('/auth/forgot-password', { email: unknown })
		);
		expect(known).toEqual({ sent: true, email: existing });
		expect(none).toEqual({ sent: true, email: unknown });
		expect(logged).toContain('[auth] Could not send the password reset email (Error).');
		expect(logged.join('\n')).not.toContain('mailfail-');
	});

	it('resending a verification link answers the same whether or not the mail failed', async () => {
		mail.failing = true;
		const known = await outcome(() =>
			verify.actions.resend(actionEvent('/auth/verify-email', { email: existing }))
		);
		const none = await outcome(() =>
			verify.actions.resend(actionEvent('/auth/verify-email', { email: unknown }))
		);
		expect(known).toEqual({ resent: true });
		expect(none).toEqual({ resent: true });
		expect(logged.join('\n')).not.toContain('mailfail-');
	});
});

describe('when this deployment cannot send mail at all', () => {
	it('reset, resend and sign-up say so, the same for every address, and create nothing', async () => {
		mail.configured = false;
		const message = "We can't send email right now. Please try again in a few minutes.";
		for (const email of [existing, unknown]) {
			const reset = (await forgot.actions.requestReset(
				actionEvent('/auth/forgot-password', { email })
			)) as { status: number; data: { error: string } };
			expect(reset.status).toBe(503);
			expect(reset.data.error).toBe(message);
			const resend = (await verify.actions.resend(
				actionEvent('/auth/verify-email', { email })
			)) as { status: number; data: { message: string } };
			expect(resend.status).toBe(503);
			expect(resend.data.message).toBe(message);
		}
		const fresh = `mailfail-new-${tag}@example.com`;
		const signUp = (await outcome(() =>
			register.actions.signUp(
				actionEvent('/auth/register', {
					name: 'New',
					email: fresh,
					password: 'mailfailpass123',
					confirmPassword: 'mailfailpass123'
				})
			)
		)) as { status: number; data: { message: string } };
		expect(signUp.status).toBe(503);
		expect(signUp.data.message).toBe(message);
		expect(await sql`select 1 from "user" where email = ${fresh}`).toHaveLength(0);
		expect(mail.sent).toEqual([]);
	});

	it('the Better Auth endpoints the forms call refuse too, so a direct call creates nothing', async () => {
		mail.configured = false;
		const origin = String(auth.options.baseURL);
		const call = (path: string, body: Record<string, string>) =>
			auth.handler(
				new Request(`${origin}/api/auth${path}`, {
					method: 'POST',
					headers: { 'content-type': 'application/json', origin },
					body: JSON.stringify(body)
				})
			);
		const direct = `mailfail-direct-${tag}@example.com`;
		const responses = [
			await call('/sign-up/email', { email: direct, password: 'mailfailpass123', name: 'Direct' }),
			await call('/request-password-reset', { email: existing }),
			await call('/send-verification-email', { email: existing })
		];
		expect(responses.map((response) => response.status)).toEqual([503, 503, 503]);
		expect(await sql`select 1 from "user" where email = ${direct}`).toHaveLength(0);
		expect(mail.sent).toEqual([]);
	});
});
