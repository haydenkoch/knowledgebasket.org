import { describe, expect, it, vi } from 'vitest';

const lookup = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => ({ lookup, default: { lookup } }));

import {
	assertSafeOutboundUrl,
	fetchSafeOutboundResource,
	normalizePublicHttpUrl
} from '../src/lib/server/url-safety';

describe('url safety helpers', () => {
	it('accepts public http and https URLs', () => {
		expect(normalizePublicHttpUrl('https://example.com/docs/file.pdf')).toBe(
			'https://example.com/docs/file.pdf'
		);
		expect(normalizePublicHttpUrl('http://1.1.1.1/file.pdf')).toBe('http://1.1.1.1/file.pdf');
	});

	it('rejects unsafe schemes and local addresses', () => {
		expect(normalizePublicHttpUrl('javascript:alert(1)')).toBeNull();
		expect(normalizePublicHttpUrl('http://localhost:3000/secret')).toBeNull();
		expect(normalizePublicHttpUrl('http://127.0.0.1/private.pdf')).toBeNull();
		expect(normalizePublicHttpUrl('http://10.0.0.5/private.pdf')).toBeNull();
	});

	it('blocks redirects to local addresses during outbound fetches', async () => {
		const fetchMock = vi.fn(async () => {
			return new Response(null, {
				status: 302,
				headers: { location: 'http://127.0.0.1/private.pdf' }
			});
		});

		await expect(
			fetchSafeOutboundResource(fetchMock as typeof fetch, 'http://1.1.1.1/resource.pdf')
		).rejects.toThrow('public http or https URL');
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it.each([
		'http://[64:ff9b::7f00:1]/',
		'http://[64:ff9b:1::a00:1]/',
		'http://[2002:7f00:1::]/',
		'http://[::7f00:1]/',
		'http://[fec0::1]/',
		'http://[100::1]/'
	])('rejects IPv6 literals that embed or alias private addresses: %s', (url) => {
		expect(normalizePublicHttpUrl(url)).toBeNull();
	});

	it('rejects hostnames that resolve to a NAT64 form of a private address', async () => {
		lookup.mockResolvedValueOnce([{ address: '64:ff9b::a9fe:a9fe', family: 6 }]);
		await expect(assertSafeOutboundUrl('https://metadata.example.org/')).rejects.toThrow(
			'private or local address'
		);
	});

	it.each([
		'http://localhost./secret',
		'http://printer.local./',
		'http://metadata.internal./',
		'https://db.workers.alt/',
		'https://db.hyperdrive.local/',
		'http://router.home.arpa/'
	])('rejects local and non-DNS names, with or without a root dot: %s', (url) => {
		expect(normalizePublicHttpUrl(url)).toBeNull();
	});

	// Review 5 round 2: the bare suffix names passed, and so did any name ending in a root dot.
	it.each([
		'http://local/',
		'http://internal/',
		'http://alt/',
		'http://home.arpa/',
		'http://LOCALHOST/',
		'https://example.com./',
		'https://example.com../'
	])('rejects a bare suffix name or a name ending in a root dot: %s', (url) => {
		expect(normalizePublicHttpUrl(url)).toBeNull();
	});

	it('refuses a host whose answers carry no address to check', async () => {
		lookup.mockResolvedValueOnce([{ address: 'rebind.example.net.', family: 4 }]);
		await expect(assertSafeOutboundUrl('https://alias.example.org/')).rejects.toThrow(
			'could not be resolved'
		);
	});

	it('re-validates the host of every redirect hop, not only the first', async () => {
		lookup.mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }]);
		lookup.mockResolvedValueOnce([{ address: '169.254.169.254', family: 4 }]);
		const fetchMock = vi.fn(async () => {
			return new Response(null, {
				status: 302,
				headers: { location: 'https://second-hop.example.org/' }
			});
		});
		await expect(
			fetchSafeOutboundResource(fetchMock as typeof fetch, 'https://first-hop.example.org/')
		).rejects.toThrow('private or local address');
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(lookup).toHaveBeenLastCalledWith('second-hop.example.org', expect.anything());
	});

	// Stripped, WordPress sends the request back to the address with the slash until the hops run out.
	it('requests an address with its final slash, on the first request and after a redirect', async () => {
		lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
		const fetchMock = vi.fn(async (url: string) =>
			url.endsWith('/')
				? new Response('page')
				: new Response(null, { status: 301, headers: { location: `${url}/` } })
		);
		for (const [url, requests] of [
			['https://tribe.example.org/jobs/', 1],
			['https://tribe.example.org/jobs', 2]
		] as const) {
			fetchMock.mockClear();
			const response = await fetchSafeOutboundResource(fetchMock as never, url);
			expect(await response.text()).toBe('page');
			expect(fetchMock).toHaveBeenCalledTimes(requests);
		}
		expect(normalizePublicHttpUrl('https://tribe.example.org/jobs/')).toBe(
			'https://tribe.example.org/jobs'
		);
	});

	it('still refuses a redirect to a private address that ends in a slash', async () => {
		lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
		const fetchMock = vi.fn(
			async () =>
				new Response(null, { status: 301, headers: { location: 'http://10.0.0.5/jobs/' } })
		);
		await expect(
			fetchSafeOutboundResource(fetchMock as never, 'https://tribe.example.org/jobs/')
		).rejects.toThrow('public http or https URL');
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});
