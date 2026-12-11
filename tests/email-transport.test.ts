import net from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// A local SMTP sink: nodemailer talks real SMTP to it, nothing leaves the machine.
type ReceivedMessage = { from: string; to: string[]; data: string };

const smtpEnv = vi.hoisted(() => ({}) as Record<string, string | undefined>);

vi.mock('$env/dynamic/private', () => ({ env: smtpEnv }));
vi.mock('$lib/server/db', () => ({ db: {} }));
vi.mock('$app/server', () => ({ getRequestEvent: () => undefined }));

const received: ReceivedMessage[] = [];
let server: net.Server;

function startSmtpSink(): Promise<number> {
	server = net.createServer((socket) => {
		let buffer = '';
		let inData = false;
		let current: ReceivedMessage = { from: '', to: [], data: '' };
		const reply = (line: string) => socket.write(`${line}\r\n`);

		reply('220 localhost test SMTP');
		socket.on('data', (chunk) => {
			buffer += chunk.toString('utf8');
			while (true) {
				if (inData) {
					const end = buffer.indexOf('\r\n.\r\n');
					if (end === -1) return;
					current.data = buffer.slice(0, end);
					buffer = buffer.slice(end + 5);
					inData = false;
					received.push(current);
					current = { from: '', to: [], data: '' };
					reply('250 OK queued');
					continue;
				}
				const lineEnd = buffer.indexOf('\r\n');
				if (lineEnd === -1) return;
				const line = buffer.slice(0, lineEnd);
				buffer = buffer.slice(lineEnd + 2);
				const command = line.slice(0, 4).toUpperCase();
				if (command === 'EHLO' || command === 'HELO') reply('250 localhost');
				else if (command === 'MAIL') {
					current.from = line.replace(/^MAIL FROM:\s*/i, '').replace(/[<>]/g, '');
					reply('250 OK');
				} else if (command === 'RCPT') {
					current.to.push(line.replace(/^RCPT TO:\s*/i, '').replace(/[<>]/g, ''));
					reply('250 OK');
				} else if (command === 'DATA') {
					inData = true;
					reply('354 End data with <CR><LF>.<CR><LF>');
				} else if (command === 'QUIT') {
					reply('221 Bye');
					socket.end();
				} else reply('250 OK');
			}
		});
	});

	return new Promise((resolve) => {
		server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port));
	});
}

function unfoldHeaders(data: string): string {
	return data.replace(/\r\n[ \t]+/g, ' ');
}

describe('email transport (nodemailer)', () => {
	beforeAll(async () => {
		const port = await startSmtpSink();
		Object.assign(smtpEnv, {
			SMTP_HOST: '127.0.0.1',
			SMTP_PORT: String(port),
			SMTP_SECURE: 'false',
			SMTP_FROM: '"Knowledge Basket" <noreply@example.com>',
			BETTER_AUTH_SECRET: '12345678901234567890123456789012',
			ORIGIN: 'http://127.0.0.1:4273'
		});
	});

	afterAll(async () => {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	});

	beforeEach(() => {
		received.length = 0;
	});

	it('delivers an HTML and text message over SMTP', async () => {
		const { sendMail } = await import('../src/lib/server/email');

		await sendMail({
			to: 'reader@example.com',
			subject: 'Transport check',
			html: '<p>Hello <strong>reader</strong></p>',
			text: 'Hello reader'
		});

		expect(received).toHaveLength(1);
		const [message] = received;
		expect(message.from).toBe('noreply@example.com');
		expect(message.to).toEqual(['reader@example.com']);
		const data = unfoldHeaders(message.data);
		expect(data).toContain('Subject: Transport check');
		expect(data).toContain('Content-Type: text/plain');
		expect(data).toContain('Content-Type: text/html');
		expect(data).toContain('Hello reader');
	});

	it('delivers a follow digest built by the marketing templates', async () => {
		const { sendMail } = await import('../src/lib/server/email');
		const { buildFollowDigestEmail } = await import('../src/lib/server/marketing-email');

		const digest = buildFollowDigestEmail({
			recipientName: 'River',
			organizations: ['River House'],
			items: [
				{
					title: 'Community Gathering',
					meta: 'Events',
					body: 'A follow-based digest card for an upcoming event.',
					href: 'https://example.com/events/community-gathering'
				}
			],
			managePreferencesUrl: 'https://example.com/account/notifications',
			unsubscribeUrl: 'https://example.com/account/privacy'
		});

		await sendMail({ to: 'river@example.com', ...digest });

		expect(received).toHaveLength(1);
		expect(received[0].to).toEqual(['river@example.com']);
		expect(unfoldHeaders(received[0].data)).toContain(`Subject: ${digest.subject}`);
	});

	it('delivers the auth verification, password reset and change-email messages', async () => {
		const { auth } = await import('../src/lib/server/auth');
		const user = {
			id: 'user-1',
			email: 'member@example.com',
			name: 'Member',
			emailVerified: false,
			createdAt: new Date(),
			updatedAt: new Date()
		};
		const url = 'http://127.0.0.1:4273/auth/callback?token=test-token';

		await auth.options.emailVerification!.sendVerificationEmail!({ user, url, token: 't1' });
		await auth.options.emailAndPassword!.sendResetPassword!({ user, url, token: 't2' });
		await auth.options.user!.changeEmail!.sendChangeEmailVerification!({
			user,
			newEmail: 'new@example.com',
			url,
			token: 't3'
		});

		expect(received.map((message) => message.to)).toEqual([
			['member@example.com'],
			['member@example.com'],
			['member@example.com']
		]);
		const subjects = received.map((message) => unfoldHeaders(message.data));
		expect(subjects[0]).toContain('Subject: Verify your Knowledge Basket email');
		expect(subjects[1]).toContain('Subject: Reset your Knowledge Basket password');
		expect(subjects[2]).toContain('Subject: Confirm your new Knowledge Basket email');
	});
});
