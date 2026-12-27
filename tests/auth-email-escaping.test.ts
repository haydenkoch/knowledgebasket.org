import { beforeEach, describe, expect, it, vi } from 'vitest';

// A member chooses their display name and the new address they ask for, so both
// are text in the mail, never markup.

const sent = vi.hoisted(() => [] as { to: string; html: string }[]);

vi.mock('$env/dynamic/private', () => ({ env: {} }));
vi.mock('$lib/server/db', () => ({ db: {} }));
vi.mock('$app/server', () => ({ getRequestEvent: () => undefined }));
vi.mock('$lib/server/email', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/email')>()),
	sendMail: async (message: { to: string; html: string }) => {
		sent.push(message);
	}
}));

const { auth } = await import('$lib/server/auth');

const user = {
	id: 'u1',
	email: 'member@example.com',
	name: '<a href="https://evil.example">Click</a><img src=x onerror=alert(1)>',
	emailVerified: false,
	createdAt: new Date(),
	updatedAt: new Date()
};
const url = 'https://knowledgebasket.org/api/auth/verify?token=a&callbackURL="><script>x</script>';

describe('auth emails escape member text', () => {
	beforeEach(() => {
		sent.length = 0;
	});

	it('every auth email shows the name, new address and link as text', async () => {
		await auth.options.emailVerification!.sendVerificationEmail!({ user, url, token: 't1' });
		await auth.options.emailAndPassword!.sendResetPassword!({ user, url, token: 't2' });
		await auth.options.user!.changeEmail!.sendChangeEmailConfirmation!({
			user,
			newEmail: '"><b>new</b>@example.com',
			url,
			token: 't3'
		});
		expect(sent).toHaveLength(3);
		for (const { html } of sent) {
			expect(html).not.toMatch(/<(img|script|b)\b/);
			expect(html).not.toContain('<a href="https://evil');
			expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
			expect(html.match(/<a /g)).toHaveLength(1);
			expect(html).toMatch(/<a [^>]*text-decoration:none/);
		}
		expect(sent[2].html).toContain('&quot;&gt;&lt;b&gt;new&lt;/b&gt;@example.com');
	});
});
