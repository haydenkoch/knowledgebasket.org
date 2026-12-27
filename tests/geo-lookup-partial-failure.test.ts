import { afterEach, expect, it, vi } from 'vitest';

vi.mock('$env/dynamic/private', () => ({ env: {} }));

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const refused = () => Promise.reject(new Error('connection refused'));

// The submit form's address search asks three services. Only two of them had a
// fallback: when Photon was down, good matches from the others were discarded
// and the form showed no results.
async function lookup(
	query: string,
	photon: (signal?: AbortSignal | null) => Promise<Response> = refused
) {
	vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
		const url = String(input);
		if (url.startsWith('https://photon.komoot.io')) return photon(init?.signal);
		if (url.includes('geocoding.geo.census.gov')) {
			return Response.json({
				result: {
					addressMatches: [
						{
							coordinates: { x: -121.5, y: 38.5 },
							matchedAddress: '123 MAIN ST, SACRAMENTO, CA',
							addressComponents: {
								fromAddress: '101',
								toAddress: '199',
								streetName: 'MAIN',
								city: 'SACRAMENTO',
								state: 'CA'
							}
						}
					]
				}
			});
		}
		return new Response('not found', { status: 404 });
	});
	const { GET } = await import('../src/routes/events/submit/geo/+server');
	const url = new URL('http://localhost/events/submit/geo?q=123 Main St Sacramento' + query);
	const response = await GET({
		url,
		request: new Request(url),
		locals: {},
		getClientAddress: () => '203.0.113.9'
	} as never);
	return (await response.json()) as { features: { properties: unknown }[] };
}

it('address lookup still returns Census matches when Photon is down', async () => {
	expect((await lookup('')).features).toHaveLength(1);
});

// slice(0, -5) cut matches off the end instead of limiting them.
it('a negative limit does not drop results', async () => {
	expect((await lookup('&limit=-5')).features).toHaveLength(1);
});

// The street was the block's number range around the name: "101 MAIN 199".
it('a Census match gives the house number that was asked for', async () => {
	expect((await lookup('')).features[0].properties).toMatchObject({
		street: '123 MAIN ST',
		city: 'SACRAMENTO',
		state: 'CA'
	});
});

it('a service that never answers does not hold back the others', async () => {
	const timeout = AbortSignal.timeout.bind(AbortSignal);
	const limit = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(20));
	const hangs = (signal?: AbortSignal | null) =>
		new Promise<Response>((_, reject) =>
			signal?.addEventListener('abort', () => reject(signal.reason))
		);
	expect((await lookup('', hangs)).features).toHaveLength(1);
	expect(limit).toHaveBeenCalledWith(4_000);
});
