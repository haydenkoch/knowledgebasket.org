import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { scrubPrivatePathCodes } from '../src/lib/shared/sentry';

type Envelope = [Record<string, unknown>, [Record<string, unknown>, unknown][]];
const sent: Envelope[] = [];

vi.mock('$env/dynamic/private', () => ({
	env: { SENTRY_DSN: 'https://public@sentry.example.test/1', SENTRY_TRACES_SAMPLE_RATE: '1' }
}));
vi.mock('$env/dynamic/public', () => ({ env: {} }));
// The real SDK builds every payload; only the last step, the network send, is
// replaced so the test can read exactly what would have left the server.
vi.mock('@sentry/sveltekit', async (importOriginal) => {
	const sdk = await importOriginal<typeof import('@sentry/sveltekit')>();
	return {
		...sdk,
		init: (options: Parameters<typeof sdk.init>[0]) =>
			sdk.init({
				...options,
				transport: () => ({
					send: async (envelope: unknown) => {
						sent.push(envelope as Envelope);
						return {};
					},
					flush: async () => true
				})
			})
	};
});

// Made-up values in the shape of issued codes.
const inviteCode = '0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9';
const feedCode = 'f9e8d7c6b5a493827160f5e4d3c2b1a0f9e8d7c6b5a493827160f5e4d3c2b1a0';

let Sentry: typeof import('@sentry/sveltekit');

beforeAll(async () => {
	Sentry = await import('@sentry/sveltekit');
	await import('../src/instrumentation.server');
});

afterAll(async () => {
	await Sentry.close();
});

/** Runs `run`, then returns everything sent and the payloads of one kind. */
async function sentBy(kind: string, run: () => void) {
	sent.length = 0;
	run();
	await Sentry.flush(2000);
	const payloads = sent.flatMap(([, items]) =>
		items.filter(([header]) => header.type === kind).map(([, payload]) => payload)
	);
	expect(payloads).toHaveLength(1);
	return { everything: JSON.stringify(sent), payload: payloads[0] as Record<string, never> };
}

function duringRequest(url: string, run: () => void, referer = url) {
	Sentry.withIsolationScope((scope) => {
		scope.setSDKProcessingMetadata({
			normalizedRequest: { url, method: 'GET', headers: { referer } }
		});
		Sentry.addBreadcrumb({ category: 'http', data: { url } });
		run();
	});
}

describe('what the server sends to Sentry', () => {
	it('leaves the invite code out of a crash report for a failed invite lookup', async () => {
		const failure = new Error(
			`Failed query: select "email" from "organization_invites" where "token" = $1\nparams: ${inviteCode}`,
			{ cause: new Error(`no invite row for ${inviteCode}`) }
		);
		failure.name = 'DrizzleQueryError';

		const { everything, payload } = await sentBy('event', () =>
			duringRequest(`https://example.com/org-invites/${inviteCode}?/accept`, () =>
				Sentry.captureException(failure)
			)
		);

		expect(everything).not.toContain(inviteCode);
		// What makes the report useful is still there.
		const event = payload as unknown as {
			exception: { values: { type: string; value: string; stacktrace: object }[] };
			request: { url: string; headers: Record<string, string> };
			breadcrumbs: { data: { url: string } }[];
		};
		expect(event.exception.values.map(({ type, value }) => ({ type, value }))).toEqual([
			{ type: 'Error', value: 'no invite row for [token]' },
			{
				type: 'DrizzleQueryError',
				value:
					'Failed query: select "email" from "organization_invites" where "token" = $1\nparams: [REDACTED]'
			}
		]);
		expect(JSON.stringify(event.exception.values[1].stacktrace)).toContain(
			'sentry-private-codes.test.ts'
		);
		expect(event.request.url).toBe('https://example.com/org-invites/[token]?/accept');
		expect(event.request.headers.referer).toBe('https://example.com/org-invites/[token]?/accept');
		expect(event.breadcrumbs[0].data.url).toBe('https://example.com/org-invites/[token]?/accept');
	});

	it('leaves a calendar feed code out of a crash report', async () => {
		const { everything, payload } = await sentBy('event', () =>
			duringRequest(`https://example.com/account/calendar/feed/${feedCode}`, () =>
				Sentry.captureException(new Error(`feed ${feedCode} could not be built`))
			)
		);

		expect(everything).not.toContain(feedCode);
		expect(payload).toMatchObject({
			exception: { values: [{ value: 'feed [token] could not be built' }] },
			request: { url: 'https://example.com/account/calendar/feed/[token]' }
		});
	});

	it('leaves the code out of a failed-query report that has no address in it', async () => {
		const { everything, payload } = await sentBy('event', () =>
			Sentry.captureException(
				new Error(`Failed query: select 1 where "token" = $1\nparams: ${inviteCode}`)
			)
		);

		expect(everything).not.toContain(inviteCode);
		expect(payload).toMatchObject({
			exception: {
				values: [{ value: 'Failed query: select 1 where "token" = $1\nparams: [REDACTED]' }]
			}
		});
	});

	it('leaves the code out of timing data, including the envelope header', async () => {
		const path = `/org-invites/${inviteCode}`;
		const { everything, payload } = await sentBy('transaction', () =>
			Sentry.startSpan(
				{ name: `GET ${path}`, op: 'http.server', attributes: { 'http.target': path } },
				() =>
					Sentry.startSpan({ name: 'load', attributes: { 'invite.lookup': inviteCode } }, () => {})
			)
		);

		expect(everything).not.toContain(inviteCode);
		expect(payload).toMatchObject({
			transaction: 'GET /org-invites/[token]',
			contexts: { trace: { op: 'http.server', data: { 'http.target': '/org-invites/[token]' } } },
			spans: [{ description: 'load', data: { 'invite.lookup': '[token]' } }]
		});
		expect(sent[0][0]).toMatchObject({ trace: { transaction: 'GET /org-invites/[token]' } });
	});

	it('leaves the code out of log lines', async () => {
		const { everything, payload } = await sentBy('log', () =>
			Sentry.logger.error(`could not load /org-invites/${inviteCode}`, {
				path: `/auth/login?redirect=%2Forg-invites%2F${inviteCode}`
			})
		);

		expect(everything).not.toContain(inviteCode);
		const [log] = (payload as unknown as { items: Record<string, never>[] }).items;
		expect(log).toMatchObject({
			body: 'could not load /org-invites/[token]',
			attributes: { path: { value: '/auth/login?redirect=%2Forg-invites%2F[token]' } }
		});
	});

	it('finds the code in an address that the later clean-up blanks or shortens', async () => {
		const padding = 'x'.repeat(2100);
		const login = 'https://example.com/auth/login';

		const crash = await sentBy('event', () =>
			duringRequest(
				login,
				() => Sentry.captureException(new Error(`no invite row for ${inviteCode}`)),
				`${login}?code=/org-invites/${inviteCode}`
			)
		);
		expect(crash.everything).not.toContain(inviteCode);
		expect(crash.payload).toMatchObject({
			exception: { values: [{ value: 'no invite row for [token]' }] },
			request: { url: login, headers: { referer: `${login}?code=[REDACTED]` } }
		});

		const line = await sentBy('log', () =>
			Sentry.logger.error(`lookup failed for ${inviteCode}`, {
				url: `/auth/login?code=/org-invites/${inviteCode}`,
				long: `/search?q=${padding}&next=/org-invites/${inviteCode}`
			})
		);
		expect(line.everything).not.toContain(inviteCode);
		const [log] = (line.payload as unknown as { items: Record<string, never>[] }).items;
		expect(log).toMatchObject({
			body: 'lookup failed for [token]',
			attributes: { url: { value: '/auth/login?code=[REDACTED]' } }
		});
	});

	it('drops a log line it cannot clean instead of failing the caller', async () => {
		const unreadable = {
			get value(): string {
				throw new Error('unreadable');
			}
		};
		sent.length = 0;

		expect(() => Sentry.logger.error('made-up log line', { nested: { unreadable } })).not.toThrow();
		await Sentry.flush(2000);

		expect(JSON.stringify(sent)).not.toContain('made-up log line');
	});

	it('does not touch ordinary paths', async () => {
		const { payload } = await sentBy('event', () =>
			duringRequest('https://example.com/orgs/made-up-org/team', () =>
				Sentry.captureException(new Error('team page failed for made-up-org'))
			)
		);

		expect(payload).toMatchObject({
			exception: { values: [{ value: 'team page failed for made-up-org' }] },
			request: { url: 'https://example.com/orgs/made-up-org/team' }
		});
	});
});

describe('scrubPrivatePathCodes', () => {
	it('removes a code written with percent escapes, and other copies of it', () => {
		const plainCode = `0${inviteCode.slice(1, 20)}1${inviteCode.slice(21)}`;
		const encodedCode = `%30${inviteCode.slice(1, 20)}%31${inviteCode.slice(21)}`;

		expect(
			scrubPrivatePathCodes({
				url: `https://example.com/account/calendar/feed/${encodedCode}?x=1`,
				message: `lookup failed for ${plainCode}`
			})
		).toEqual({
			url: 'https://example.com/account/calendar/feed/[token]?x=1',
			message: 'lookup failed for [token]'
		});
	});

	it('removes a code from a redirect address that was encoded twice', () => {
		const once = encodeURIComponent(`/org-invites/${inviteCode}?/accept`);
		const twice = encodeURIComponent(`/auth/login?redirect=${once}`);
		const scrubbed = scrubPrivatePathCodes({
			next: `/auth/google?next=${twice}`,
			note: inviteCode
		});

		expect(JSON.stringify(scrubbed)).not.toContain(inviteCode);
		expect(scrubbed.next).toBe(
			'/auth/google?next=%2Fauth%2Flogin%3Fredirect%3D%252Forg-invites%252F[token]%253F%252Faccept'
		);
		expect(scrubbed.note).toBe('[token]');
	});

	it('removes a code when the route name itself is percent-escaped', () => {
		const escapedCode = `%30${inviteCode.slice(1)}`;
		const scrubbed = scrubPrivatePathCodes({
			url: `https://example.com/%6Frg-invites/${inviteCode}`,
			feed: `https://example.com/account/calendar/%66eed/${feedCode}`,
			redirect: `/auth/login?redirect=%252F%256Frg-invites%252F${inviteCode}`,
			cause: `no invite row for ${escapedCode}`,
			shouted: `no feed for ${feedCode.toUpperCase()}`
		});

		expect(scrubbed).toEqual({
			url: 'https://example.com/%6Frg-invites/[token]',
			feed: 'https://example.com/account/calendar/%66eed/[token]',
			redirect: '/auth/login?redirect=%252F%256Frg-invites%252F[token]',
			cause: 'no invite row for [token]',
			shouted: 'no feed for [token]'
		});
	});

	it('leaves trace ids, release hashes and ids alone even when one sits in the path', () => {
		const traceId = '0123456789abcdef0123456789abcdef';
		const release = '0123456789abcdef0123456789abcdef01234567';
		const payload = {
			transaction: `GET /account/calendar/feed/${traceId}`,
			url: `/org-invites/${release}`,
			contexts: { trace: { trace_id: traceId } },
			release
		};

		expect(scrubPrivatePathCodes(payload)).toEqual({
			transaction: 'GET /account/calendar/feed/[token]',
			url: '/org-invites/[token]',
			contexts: { trace: { trace_id: traceId } },
			release
		});
	});

	it('scrubs a value that contains itself', () => {
		const payload: { url: string; self?: unknown } = { url: `/org-invites/${inviteCode}` };
		payload.self = payload;

		const scrubbed = scrubPrivatePathCodes(payload) as { url: string; self: { url: string } };

		expect(scrubbed.url).toBe('/org-invites/[token]');
		expect(scrubbed.self).toBe(scrubbed);
		expect(payload.url).toContain(inviteCode);
	});

	it('masks an odd path segment without blanking the same text elsewhere', () => {
		expect(
			scrubPrivatePathCodes({
				transaction: 'GET /account/calendar/feed/http.server',
				op: 'http.server',
				context_line: 'link: `/org-invites/${token}`',
				other_line: 'return `${token}`;'
			})
		).toEqual({
			transaction: 'GET /account/calendar/feed/[token]',
			op: 'http.server',
			context_line: 'link: `/org-invites/[token]`',
			other_line: 'return `${token}`;'
		});
	});

	it('copies instead of writing to frozen or shared objects', () => {
		const headers = Object.freeze({ referer: `/org-invites/${inviteCode}` });
		const untouched = Object.freeze({ method: 'GET' });
		const payload = Object.freeze({
			request: Object.freeze({ headers, again: headers }),
			untouched
		});

		const scrubbed = scrubPrivatePathCodes(payload);

		expect(scrubbed).toEqual({
			request: {
				headers: { referer: '/org-invites/[token]' },
				again: { referer: '/org-invites/[token]' }
			},
			untouched: { method: 'GET' }
		});
		expect(scrubbed.untouched).toBe(untouched);
		expect(headers.referer).toContain(inviteCode);
	});

	it('returns the same object when there is nothing to remove', () => {
		const payload = { message: 'Failed query: select 1', path: '/orgs/made-up-org/team' };

		expect(scrubPrivatePathCodes(payload)).toBe(payload);
	});
});
