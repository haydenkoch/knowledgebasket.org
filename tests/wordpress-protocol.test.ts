import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
	createWordPressLoginState,
	matchesWordPressState,
	safeWordPressReturnPath,
	signWordPressRequest
} from '../src/lib/server/wordpress-protocol';

describe('WordPress login handoff', () => {
	it('rejects open redirects and control characters', () => {
		for (const path of [
			'https://evil.example',
			'//evil.example',
			'/\\evil.example',
			'/\nLocation:evil',
			null
		]) {
			expect(safeWordPressReturnPath(path)).toBe('/account');
		}
		expect(safeWordPressReturnPath('/account/saved?type=events')).toBe(
			'/account/saved?type=events'
		);
	});
	it('creates independent browser state and a matching verifier challenge', () => {
		const first = createWordPressLoginState('/account');
		const second = createWordPressLoginState('/account');
		expect(first.state).not.toBe(second.state);
		expect(first.verifier).not.toBe(second.verifier);
		expect(first.challenge).toBe(createHash('sha256').update(first.verifier).digest('base64url'));
		expect(matchesWordPressState(first.state, first.state)).toBe(true);
		expect(matchesWordPressState(second.state, first.state)).toBe(false);
		expect(matchesWordPressState(null, first.state)).toBe(false);
		expect(matchesWordPressState('short', first.state)).toBe(false);
	});
	it('binds service signatures to route, timestamp, nonce and the exact body', () => {
		const sign = (route: string, body = '{}', timestamp = '1700000000', nonce = 'a'.repeat(64)) =>
			signWordPressRequest(route, body, 'secret'.repeat(8), timestamp, nonce);
		const expected = sign('/kb/v1/auth/session');
		expect(sign('/kb/v1/auth/session')).toBe(expected);
		expect(sign('/kb/v1/auth/logout')).not.toBe(expected);
		expect(sign('/kb/v1/auth/session', '{ }')).not.toBe(expected);
		expect(sign('/kb/v1/auth/session', '{}', '1700000001')).not.toBe(expected);
		expect(sign('/kb/v1/auth/session', '{}', '1700000000', 'b'.repeat(64))).not.toBe(expected);
		expect(() => signWordPressRequest('/test', '{}', 'short', '1', 'nonce')).toThrow();
	});
});
