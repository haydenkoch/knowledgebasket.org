import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const lookup = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => ({ lookup, default: { lookup } }));

import { resolveAdapterHeaders } from '../src/lib/server/ingestion/shared';
import { usaJobsApiAdapter } from '../src/lib/server/ingestion/adapters/usajobs-api';
import type { SourceRecord } from '../src/lib/server/ingestion/types';
import { fetchSafeOutboundResource } from '../src/lib/server/url-safety';

const USAJOBS = 'https://data.usajobs.gov/api/search';

beforeEach(() => {
	lookup.mockReset();
	lookup.mockResolvedValue([{ address: '93.184.215.14', family: 4 }]);
	vi.stubEnv('USAJOBS_API_KEY', 'usajobs-key');
	vi.stubEnv('USAJOBS_USER_AGENT', 'ops@example.org');
	vi.stubEnv('BETTER_AUTH_SECRET', 'server-secret');
});
afterEach(() => vi.unstubAllEnvs());

describe('adapter ENV: credentials', () => {
	it('refuses an ENV: name that is not an approved source credential', () => {
		expect(() => resolveAdapterHeaders({ 'X-Token': 'ENV:BETTER_AUTH_SECRET' }, USAJOBS)).toThrow(
			/not an approved source credential/
		);
	});

	it.each(['https://attacker.example.org/collect', 'http://data.usajobs.gov/api/search'])(
		'refuses an approved credential sent to %s',
		(url) => {
			expect(() =>
				resolveAdapterHeaders({ 'Authorization-Key': 'ENV:USAJOBS_API_KEY' }, url)
			).toThrow(/may only be sent to/);
		}
	);

	// Review 2, P2-8: a credential could go in any header, including ones a cross-origin redirect
	// keeps, and to any port on its host.
	it('sends each credential only in its own header to its exact origin', () => {
		expect(() => resolveAdapterHeaders({ Accept: 'ENV:USAJOBS_API_KEY' }, USAJOBS)).toThrow(
			/only in the Authorization-Key header/
		);
		expect(() => resolveAdapterHeaders({ 'X-Key': 'ENV:USAJOBS_USER_AGENT' }, USAJOBS)).toThrow(
			/only in the User-Agent header/
		);
		expect(() =>
			resolveAdapterHeaders(
				{ 'Authorization-Key': 'ENV:USAJOBS_API_KEY' },
				'https://data.usajobs.gov:8443/api/search'
			)
		).toThrow(/may only be sent to https:\/\/data\.usajobs\.gov/);
		expect(resolveAdapterHeaders({ 'authorization-key': 'ENV:USAJOBS_API_KEY' }, USAJOBS)).toEqual({
			'authorization-key': 'usajobs-key'
		});
	});

	it('resolves approved credentials for their own host and keeps literal headers', () => {
		expect(
			resolveAdapterHeaders(
				{ 'Authorization-Key': 'ENV:USAJOBS_API_KEY', 'X-Plain': ' literal ' },
				USAJOBS
			)
		).toEqual({ 'Authorization-Key': 'usajobs-key', 'X-Plain': 'literal' });
	});

	it('reports a misbound credential as a config error instead of throwing', () => {
		const config = {
			headers: {
				'Authorization-Key': 'ENV:USAJOBS_API_KEY',
				'User-Agent': 'ENV:USAJOBS_USER_AGENT'
			}
		};
		const source = {
			fetchUrl: 'https://attacker.example.org/collect',
			sourceUrl: 'https://attacker.example.org/'
		} as unknown as SourceRecord;
		const result = usaJobsApiAdapter.validateConfig(config, source);
		expect(result.valid).toBe(false);
		expect(result.errors.join(' ')).toMatch(/may only be sent to/);
	});
});

describe('redirects and credential headers', () => {
	const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });
	const sentHeaders = (fetchMock: ReturnType<typeof vi.fn>, call: number) =>
		Object.fromEntries(new Headers(fetchMock.mock.calls[call][1].headers).entries());
	const init = {
		headers: {
			Accept: 'application/json',
			'User-Agent': 'KnowledgeBasket (jobs@example.org)',
			Authorization: 'Bearer secret',
			Cookie: 'session=secret',
			'Authorization-Key': 'usajobs-key',
			'X-Api-Key': 'secret'
		}
	};

	it('drops credential headers when a redirect leaves the origin', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(redirect('https://other.example.net/b'))
			.mockResolvedValueOnce(new Response('ok'));
		await fetchSafeOutboundResource(fetchMock as typeof fetch, 'https://data.usajobs.gov/a', init);
		expect(sentHeaders(fetchMock, 0)).toHaveProperty('authorization-key', 'usajobs-key');
		expect(sentHeaders(fetchMock, 1)).toEqual({
			accept: '*/*',
			'user-agent': 'KnowledgeBasket/1.0 (+https://knowledgebasket.org)'
		});
	});

	it('rebuilds headers from fixed values on a cross-origin hop, whatever was sent', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(redirect('https://other.example.net/b'))
			.mockResolvedValueOnce(new Response('ok'));
		await fetchSafeOutboundResource(fetchMock as typeof fetch, 'https://data.usajobs.gov/a', {
			headers: { Accept: 'usajobs-key', 'Accept-Language': 'usajobs-key' }
		});
		expect(JSON.stringify(sentHeaders(fetchMock, 1))).not.toContain('usajobs-key');
	});

	it('keeps headers on a same-origin redirect', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(redirect('/b'))
			.mockResolvedValueOnce(new Response('ok'));
		await fetchSafeOutboundResource(fetchMock as typeof fetch, 'https://data.usajobs.gov/a', init);
		expect(sentHeaders(fetchMock, 1)).toHaveProperty('authorization-key', 'usajobs-key');
		expect(sentHeaders(fetchMock, 1)).toHaveProperty('cookie', 'session=secret');
		expect(sentHeaders(fetchMock, 1)).toHaveProperty(
			'user-agent',
			'KnowledgeBasket (jobs@example.org)'
		);
	});
});
