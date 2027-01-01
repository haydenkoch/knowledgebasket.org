import { describe, expect, it } from 'vitest';
import { scrubPrivatePathCodes } from '../src/lib/shared/sentry';

// Made-up values in the shape of issued codes.
const inviteCode = '0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9';
const feedCode = 'f9e8d7c6b5a493827160f5e4d3c2b1a0f9e8d7c6b5a493827160f5e4d3c2b1a0';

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
