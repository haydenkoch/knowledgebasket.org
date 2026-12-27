import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { applyAiEnrichment } from '../src/lib/server/ingestion/ai-enrichment';

beforeEach(() => void vi.stubEnv('OPENAI_API_KEY', 'test-key'));
afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

// The model call is mocked; nothing leaves the machine.
it('keeps the street when the model returns only a city and state', async () => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => ({
			ok: true,
			status: 200,
			json: async () => ({
				model: 'gpt-5-mini',
				output_text: JSON.stringify({
					offers: [],
					people: [],
					locationParts: {
						name: 'Community Hall',
						street: '',
						city: 'Sacramento',
						state: 'CA',
						postalCode: '',
						country: 'US',
						confidence: 0.6
					},
					fieldSuggestions: [],
					conflicts: [],
					notes: []
				})
			})
		}))
	);
	const url = 'https://example.org/events/spring-gathering';
	const result = await applyAiEnrichment(
		{
			id: 's1',
			name: 'Example',
			slug: 'example',
			sourceUrl: 'https://example.org',
			adapterConfig: {
				aiEnrichment: { enabled: true, maxRecordsPerRun: 1, minDescriptionLength: 20 }
			}
		} as never,
		[
			{
				fields: { description: 'A spring gathering at Community Hall in Sacramento, CA.' },
				sourceItemId: 'e1',
				sourceItemUrl: url
			}
		],
		[
			{
				coil: 'events',
				title: 'Spring Gathering',
				url,
				description: 'A spring gathering with food and song at Community Hall in Sacramento, CA.',
				organization_name: null,
				cost: null,
				location_name: 'Community Hall',
				location_address: '120 Main St, Sacramento, CA 95814',
				location_city: null,
				location_state: null,
				location_zip: null
			} as never
		],
		[{}],
		[{}],
		[{}]
	);
	expect((result.records[0] as { location_address: string }).location_address).toBe(
		'120 Main St, Sacramento, CA 95814'
	);
});
