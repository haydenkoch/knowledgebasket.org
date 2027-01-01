import { Buffer } from 'node:buffer';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

// Names that never resolve through public DNS. `.alt` is reserved for non-DNS names (RFC 9476):
// workerd's node:dns answers `*.workers.alt` (and `*.hyperdrive.local`) with a synthetic address
// that its connect() routes to an internal service instead of the internet.
// Each blocks the bare name too: `localhost`, `home.arpa`.
const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.alt', '.home.arpa'];

const privateAddressBlockList = new BlockList();
privateAddressBlockList.addSubnet('0.0.0.0', 8, 'ipv4');
privateAddressBlockList.addSubnet('10.0.0.0', 8, 'ipv4');
privateAddressBlockList.addSubnet('100.64.0.0', 10, 'ipv4');
privateAddressBlockList.addSubnet('127.0.0.0', 8, 'ipv4');
privateAddressBlockList.addSubnet('169.254.0.0', 16, 'ipv4');
privateAddressBlockList.addSubnet('172.16.0.0', 12, 'ipv4');
privateAddressBlockList.addSubnet('192.0.0.0', 24, 'ipv4');
privateAddressBlockList.addSubnet('192.0.2.0', 24, 'ipv4');
privateAddressBlockList.addSubnet('192.168.0.0', 16, 'ipv4');
privateAddressBlockList.addSubnet('198.18.0.0', 15, 'ipv4');
privateAddressBlockList.addSubnet('198.51.100.0', 24, 'ipv4');
privateAddressBlockList.addSubnet('203.0.113.0', 24, 'ipv4');
privateAddressBlockList.addSubnet('224.0.0.0', 4, 'ipv4');
privateAddressBlockList.addSubnet('240.0.0.0', 4, 'ipv4');
privateAddressBlockList.addSubnet('255.255.255.255', 32, 'ipv4');
privateAddressBlockList.addSubnet('::', 128, 'ipv6');
privateAddressBlockList.addSubnet('::1', 128, 'ipv6');
privateAddressBlockList.addSubnet('fc00::', 7, 'ipv6');
privateAddressBlockList.addSubnet('fe80::', 10, 'ipv6');
privateAddressBlockList.addSubnet('ff00::', 8, 'ipv6');
privateAddressBlockList.addSubnet('2001:db8::', 32, 'ipv6');
privateAddressBlockList.addSubnet('fec0::', 10, 'ipv6');
privateAddressBlockList.addSubnet('100::', 64, 'ipv6');
// IPv6 forms that carry an IPv4 address (IPv4-mapped ::ffff:0:0/96 is matched by BlockList
// against the IPv4 rules already): IPv4-compatible, NAT64 and 6to4 could otherwise reach
// 127.0.0.1 or 169.254.169.254 through a gateway. Blocked whole rather than decoded: a host
// behind a DNS64 resolver could then not reach IPv4-only sites, which Workers' resolver
// (cloudflare-dns.com, not a DNS64 service) does not hit.
privateAddressBlockList.addSubnet('::', 96, 'ipv6');
privateAddressBlockList.addSubnet('64:ff9b::', 96, 'ipv6');
privateAddressBlockList.addSubnet('64:ff9b:1::', 48, 'ipv6');
privateAddressBlockList.addSubnet('2002::', 16, 'ipv6');

function parseHttpUrl(value: string | null | undefined): URL | null {
	const normalized = value?.trim();
	if (!normalized) return null;

	try {
		const parsed = new URL(normalized);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
		if (parsed.username || parsed.password) return null;
		return parsed;
	} catch {
		return null;
	}
}

function isBlockedHostname(hostname: string): boolean {
	const normalized = hostname.trim().toLowerCase();
	// A root dot (`example.com.`) names the same host by another spelling: refuse it outright.
	if (normalized.endsWith('.')) return true;
	return (
		normalized === '0.0.0.0' ||
		BLOCKED_HOST_SUFFIXES.some(
			(suffix) => normalized === suffix.slice(1) || normalized.endsWith(suffix)
		)
	);
}

function isBlockedIpAddress(value: string): boolean {
	// URL hostnames keep IPv6 literals in brackets, which isIP does not accept.
	const address = value.replace(/^\[(.*)\]$/, '$1');
	const family = isIP(address);
	if (family === 0) return false;
	return privateAddressBlockList.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

export function normalizePublicHttpUrl(value: string | null | undefined): string | null {
	const parsed = parseHttpUrl(value);
	if (!parsed) return null;
	if (isBlockedHostname(parsed.hostname)) return null;
	if (isBlockedIpAddress(parsed.hostname)) return null;
	const normalized = parsed.toString().replace(/\/$/, '');
	return normalized || null;
}

/**
 * Refuses URLs whose host is, or resolves to, a private, loopback, link-local or reserved address.
 * Literal IPs are checked as written; hostnames are resolved and every record must be public.
 * fetchSafeOutboundResource repeats this for each redirect hop.
 *
 * Residual risk, DNS rebinding: this lookup and the later fetch() resolve the host separately, so a
 * host with a short TTL can answer public here and private to fetch(). It cannot be closed here:
 * - On Workers, node:dns is workerd's DNS-over-HTTPS client (cloudflare-dns.com), and fetch() has no
 *   way to connect to a pre-resolved IP: `cf.resolveOverride` only works for hostnames proxied on
 *   our own zone (workers-types). Rewriting the URL to the IP would break TLS and Host routing.
 * - Cloudflare's own outbound network is what stops private targets on the edge. workerd's config
 *   schema (struct Network) documents that the default `internet` service behind global fetch()
 *   allows "connections to publicly-routable addresses only", to prevent SSRF; that the production
 *   edge behaves the same is our inference, not something this code verifies.
 * - Under Node (local dev, tests, scripts) global fetch() has no such filter, so rebinding is open
 *   there; treat this check as best effort outside Workers.
 */
export async function assertSafeOutboundUrl(value: string | null | undefined): Promise<string> {
	const parsed = parseHttpUrl(value);
	if (!parsed || !normalizePublicHttpUrl(value)) {
		throw new Error('URL must be a public http or https URL.');
	}
	// Request the address as given: a site that adds the final slash would redirect a stripped one forever.
	const requested = parsed.toString();
	if (isIP(parsed.hostname.replace(/^\[(.*)\]$/, '$1'))) return requested;

	let records: Array<{ address: string; family: number }>;
	try {
		records = (await lookup(parsed.hostname, {
			all: true,
			verbatim: true
		})) as Array<{ address: string; family: number }>;
	} catch {
		throw new Error('URL host could not be resolved.');
	}

	// Workers' resolver passes DNS-over-HTTPS answers through, CNAME targets included: those are
	// names, not addresses, so at least one real address must be there to check.
	if (!records.some((record) => isIP(record.address))) {
		throw new Error('URL host could not be resolved.');
	}

	if (records.some((record) => isBlockedIpAddress(record.address))) {
		throw new Error('URL must not resolve to a private or local address.');
	}

	return requested;
}

// Another origin gets only these fixed headers, never anything set for the first one: any header
// there, even Accept or a source's User-Agent (USAJOBS wants the registered email), could carry
// a credential.
const CROSS_ORIGIN_HEADERS = {
	accept: '*/*',
	'user-agent': 'KnowledgeBasket/1.0 (+https://knowledgebasket.org)'
};

export async function fetchSafeOutboundResource(
	fetchImpl: typeof fetch,
	value: string,
	init: RequestInit = {},
	maxRedirects = 5
): Promise<Response> {
	let currentUrl = await assertSafeOutboundUrl(value);
	let headers = new Headers(init.headers);

	for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount += 1) {
		const response = await fetchImpl(currentUrl, {
			...init,
			headers,
			redirect: 'manual'
		});

		if (response.status >= 300 && response.status < 400) {
			const location = response.headers.get('location');
			if (!location) return response;
			const nextUrl = await assertSafeOutboundUrl(new URL(location, currentUrl).toString());
			// Headers belong to the origin they were set for (Authorization, Cookie, API keys, Host),
			// so a hop to another origin starts again from fixed values.
			if (new URL(nextUrl).origin !== new URL(currentUrl).origin) {
				headers = new Headers(CROSS_ORIGIN_HEADERS);
			}
			currentUrl = nextUrl;
			continue;
		}

		return response;
	}

	throw new Error('Too many redirects while fetching external resource.');
}

/** Reads a response body, giving up once it passes maxBytes instead of buffering it all. */
export async function readBodyWithLimit(response: Response, maxBytes: number): Promise<Buffer> {
	const tooLarge = () => new Error(`Response is larger than ${maxBytes} bytes.`);
	if (Number(response.headers.get('content-length')) > maxBytes) {
		await response.body?.cancel();
		throw tooLarge();
	}
	const chunks: Uint8Array[] = [];
	let size = 0;
	const reader = response.body?.getReader();
	while (reader) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > maxBytes) {
			await reader.cancel();
			throw tooLarge();
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks);
}
