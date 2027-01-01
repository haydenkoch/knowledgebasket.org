import Anthropic from '@anthropic-ai/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createAnthropicProvider,
	type AnthropicMessagesClient
} from '../src/lib/server/llm/anthropic';
import { generateStructured, inferProviderFromModel, resolveLlm } from '../src/lib/server/llm';
import { createOpenAiProvider } from '../src/lib/server/llm/openai';
import {
	countUnionTypes,
	toAnthropicSchema,
	validateAgainstSchema
} from '../src/lib/server/llm/schema';
import { aiEnrichmentSchema, normalizeFacts } from '../src/lib/server/ingestion/ai-enrichment';
import { computeQualityFlags } from '../src/lib/server/ingestion/evidence';
import type { NormalizedRecord } from '../src/lib/server/ingestion/types';

const schema = {
	type: 'object',
	properties: {
		title: { type: 'string' },
		amount: { type: ['number', 'null'] }
	},
	required: ['title', 'amount'],
	additionalProperties: false
};

const request = {
	task: 'test_task',
	instructions: 'Return the title.',
	input: '{"text":"hello"}',
	schema
};

const noSleep = async (_ms: number) => {};

function clearLlmEnv() {
	vi.stubEnv('LLM_PROVIDER', '');
	vi.stubEnv('LLM_MODEL', '');
	vi.stubEnv('OPENAI_INGESTION_MODEL', '');
	vi.stubEnv('OPENAI_API_KEY', '');
	vi.stubEnv('ANTHROPIC_API_KEY', '');
}

function claudeMessage(overrides: Partial<Anthropic.Message> = {}): Anthropic.Message {
	return {
		id: 'msg_1',
		type: 'message',
		role: 'assistant',
		model: 'claude-haiku-5-5',
		content: [{ type: 'text', text: '{"title":"hello","amount":null}', citations: null }],
		stop_reason: 'end_turn',
		stop_sequence: null,
		usage: { input_tokens: 10, output_tokens: 5 },
		...overrides
	} as Anthropic.Message;
}

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('schema validation', () => {
	it('accepts a matching value and reports each problem otherwise', () => {
		expect(validateAgainstSchema({ title: 'a', amount: null }, schema)).toEqual([]);
		expect(validateAgainstSchema({ title: 'a', amount: 2 }, schema)).toEqual([]);
		expect(validateAgainstSchema({ title: 1, amount: 'x', extra: true }, schema)).toEqual([
			'$.title should be string',
			'$.amount should be number or null',
			'$.extra is not allowed'
		]);
		expect(validateAgainstSchema({ title: 'a' }, schema)).toEqual(['$.amount is missing']);
		expect(validateAgainstSchema([], schema)).toEqual(['$ should be object']);
	});

	it('rewrites nullable types as anyOf for Claude', () => {
		const converted = toAnthropicSchema(schema);
		expect((converted.properties as Record<string, unknown>).amount).toEqual({
			anyOf: [{ type: 'number' }, { type: 'null' }]
		});
		expect(validateAgainstSchema({ title: 'a', amount: null }, converted)).toEqual([]);
		expect(validateAgainstSchema({ title: 'a', amount: 'x' }, converted)).toEqual([
			'$.amount matches none of the allowed shapes'
		]);
	});

	it('keeps the enrichment schema within Claude limits', () => {
		const converted = toAnthropicSchema(aiEnrichmentSchema);
		expect(countUnionTypes(converted)).toBeLessThanOrEqual(16);
		expect(JSON.stringify(converted)).not.toContain('"type":["');
		const location = (converted.properties as Record<string, Record<string, unknown>>)
			.locationParts;
		expect(location.anyOf).toHaveLength(2);
		expect(location.type).toBeUndefined();
	});
});

describe('provider resolution', () => {
	it('prefers an explicit provider, then LLM_PROVIDER, then the model prefix, then keys', () => {
		clearLlmEnv();
		expect(resolveLlm()).toBeNull();

		vi.stubEnv('ANTHROPIC_API_KEY', 'a-key');
		expect(resolveLlm()).toEqual({
			provider: 'anthropic',
			model: 'claude-haiku-5-5',
			configured: true
		});

		vi.stubEnv('OPENAI_API_KEY', 'o-key');
		expect(resolveLlm()?.provider).toBe('openai');
		expect(resolveLlm({ model: 'claude-sonnet-5-5' })).toEqual({
			provider: 'anthropic',
			model: 'claude-sonnet-5-5',
			configured: true
		});

		vi.stubEnv('LLM_PROVIDER', 'anthropic');
		expect(resolveLlm()?.provider).toBe('anthropic');
		expect(resolveLlm({ provider: 'openai' })?.provider).toBe('openai');

		vi.stubEnv('LLM_PROVIDER', 'none');
		expect(resolveLlm({ provider: 'openai' })).toBeNull();
	});

	it('skips a model that belongs to the other provider', () => {
		clearLlmEnv();
		vi.stubEnv('OPENAI_INGESTION_MODEL', 'gpt-5-nano');
		expect(resolveLlm({ provider: 'openai' })?.model).toBe('gpt-5-nano');
		expect(resolveLlm({ provider: 'anthropic', model: 'gpt-5-mini' })).toEqual({
			provider: 'anthropic',
			model: 'claude-haiku-5-5',
			configured: false
		});
		vi.stubEnv('LLM_MODEL', 'claude-sonnet-5-5');
		expect(resolveLlm({ provider: 'anthropic' })?.model).toBe('claude-sonnet-5-5');
		expect(resolveLlm({ provider: 'openai' })?.model).toBe('gpt-5-nano');
	});

	it('infers providers from model ids', () => {
		expect(inferProviderFromModel('claude-haiku-5-5')).toBe('anthropic');
		expect(inferProviderFromModel('gpt-5-mini')).toBe('openai');
		expect(inferProviderFromModel('o4-mini')).toBe('openai');
		expect(inferProviderFromModel('llama-3')).toBeNull();
	});
});

describe('OpenAI provider', () => {
	it('sends strict JSON schema and returns validated data', async () => {
		clearLlmEnv();
		const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
			const body = JSON.parse(String(init.body));
			expect(body.text.format).toEqual(
				expect.objectContaining({ type: 'json_schema', strict: true, name: 'test_task', schema })
			);
			expect(body.reasoning).toEqual({ effort: 'low' });
			expect(init.signal).toBeInstanceOf(AbortSignal);
			return new Response(
				JSON.stringify({
					model: 'gpt-5-mini-2026',
					output_text: '{"title":"hello","amount":3}',
					usage: { input_tokens: 12, output_tokens: 4 }
				}),
				{ status: 200 }
			);
		});
		vi.stubGlobal('fetch', fetchMock);

		const result = await generateStructured(
			{ ...request, effort: 'low' },
			{ provider: 'openai', providers: { openai: createOpenAiProvider({ apiKey: 'k' }) } }
		);
		expect(result).toEqual({
			data: { title: 'hello', amount: 3 },
			provider: 'openai',
			model: 'gpt-5-mini-2026',
			usage: { inputTokens: 12, outputTokens: 4 }
		});
	});

	it('retries rate limits and server errors, but not bad requests', async () => {
		clearLlmEnv();
		const replies = [
			new Response('busy', { status: 429, headers: { 'retry-after': '1' } }),
			new Response('down', { status: 503 }),
			new Response(JSON.stringify({ output_text: '{"title":"ok","amount":null}' }), { status: 200 })
		];
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => replies.shift())
		);
		const sleep = vi.fn(noSleep);
		const providers = { openai: createOpenAiProvider({ apiKey: 'k' }) };
		const result = await generateStructured(request, { provider: 'openai', providers }, { sleep });
		expect(result.data).toEqual({ title: 'ok', amount: null });
		expect(sleep).toHaveBeenCalledTimes(2);
		expect(sleep.mock.calls[0]?.[0]).toBe(1000);

		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('bad', { status: 400 }))
		);
		await expect(
			generateStructured(request, { provider: 'openai', providers }, { sleep: noSleep })
		).rejects.toMatchObject({ kind: 'http', status: 400 });
		expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
	});

	it('treats incomplete replies and refusals as errors', async () => {
		clearLlmEnv();
		const providers = { openai: createOpenAiProvider({ apiKey: 'k' }) };
		vi.stubGlobal(
			'fetch',
			vi.fn(
				async () =>
					new Response(
						JSON.stringify({
							status: 'incomplete',
							incomplete_details: { reason: 'max_output_tokens' },
							output_text: '{"title":'
						})
					)
			)
		);
		await expect(
			generateStructured(request, { provider: 'openai', providers }, { sleep: noSleep })
		).rejects.toMatchObject({ kind: 'truncated' });

		vi.stubGlobal(
			'fetch',
			vi.fn(
				async () =>
					new Response(
						JSON.stringify({
							output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'No.' }] }]
						})
					)
			)
		);
		await expect(
			generateStructured(request, { provider: 'openai', providers }, { sleep: noSleep })
		).rejects.toMatchObject({ kind: 'refusal' });
		expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
	});

	it('retries a reply that fails validation once, then gives up', async () => {
		clearLlmEnv();
		const fetchMock = vi.fn(
			async () => new Response(JSON.stringify({ output_text: '{"title":5,"amount":null}' }))
		);
		vi.stubGlobal('fetch', fetchMock);
		await expect(
			generateStructured(
				request,
				{ provider: 'openai', providers: { openai: createOpenAiProvider({ apiKey: 'k' }) } },
				{ sleep: noSleep }
			)
		).rejects.toMatchObject({ kind: 'invalid_output' });
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('reports a missing key without calling out', async () => {
		clearLlmEnv();
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		await expect(
			generateStructured(request, { provider: 'openai' }, { sleep: noSleep })
		).rejects.toMatchObject({ kind: 'not_configured' });
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe('Claude provider', () => {
	it('sends structured output config with anyOf schema and low effort', async () => {
		clearLlmEnv();
		const create = vi.fn(async () => claudeMessage());
		const provider = createAnthropicProvider({ client: { messages: { create } } });
		const result = await generateStructured(
			{ ...request, effort: 'low', timeoutMs: 5000 },
			{ provider: 'anthropic', providers: { anthropic: provider } }
		);
		expect(result).toEqual({
			data: { title: 'hello', amount: null },
			provider: 'anthropic',
			model: 'claude-haiku-5-5',
			usage: { inputTokens: 10, outputTokens: 5 }
		});
		const [body, options] = create.mock.calls[0] as unknown as [
			Anthropic.MessageCreateParamsNonStreaming,
			{ timeout: number; signal: AbortSignal }
		];
		expect(body.model).toBe('claude-haiku-5-5');
		expect(body.system).toBe('Return the title.');
		expect(body.messages).toEqual([{ role: 'user', content: '{"text":"hello"}' }]);
		expect(body.output_config).toEqual({
			effort: 'low',
			format: { type: 'json_schema', schema: toAnthropicSchema(schema) }
		});
		expect(body).not.toHaveProperty('temperature');
		expect(options).toEqual({ timeout: 5000, signal: expect.any(AbortSignal) });
	});

	it('leaves effort off for models that do not take it', async () => {
		clearLlmEnv();
		const create = vi.fn(async () => claudeMessage({ model: 'claude-haiku-4-5' }));
		const provider = createAnthropicProvider({ client: { messages: { create } } });
		await generateStructured(
			{ ...request, effort: 'low', model: 'claude-haiku-4-5' },
			{ provider: 'anthropic', providers: { anthropic: provider } }
		);
		const [body] = create.mock.calls[0] as unknown as [Anthropic.MessageCreateParamsNonStreaming];
		expect(body.output_config).toEqual({
			format: { type: 'json_schema', schema: toAnthropicSchema(schema) }
		});
	});

	it('does not retry refusals or truncation, and retries overloads', async () => {
		clearLlmEnv();
		const refusal = vi.fn(async () => claudeMessage({ stop_reason: 'refusal', content: [] }));
		await expect(
			generateStructured(
				request,
				{
					provider: 'anthropic',
					providers: {
						anthropic: createAnthropicProvider({ client: { messages: { create: refusal } } })
					}
				},
				{ sleep: noSleep }
			)
		).rejects.toMatchObject({ kind: 'refusal' });
		expect(refusal).toHaveBeenCalledTimes(1);

		const truncated = vi.fn(async () => claudeMessage({ stop_reason: 'max_tokens' }));
		await expect(
			generateStructured(
				request,
				{
					provider: 'anthropic',
					providers: {
						anthropic: createAnthropicProvider({ client: { messages: { create: truncated } } })
					}
				},
				{ sleep: noSleep }
			)
		).rejects.toMatchObject({ kind: 'truncated' });

		let calls = 0;
		const overloaded = vi.fn(async () => {
			calls += 1;
			if (calls === 1) {
				throw new Anthropic.APIError(529, { type: 'error' }, 'Overloaded', new Headers());
			}
			return claudeMessage();
		});
		const sleep = vi.fn(noSleep);
		const result = await generateStructured(
			request,
			{
				provider: 'anthropic',
				providers: {
					anthropic: createAnthropicProvider({ client: { messages: { create: overloaded } } })
				}
			},
			{ sleep }
		);
		expect(result.data).toEqual({ title: 'hello', amount: null });
		expect(sleep).toHaveBeenCalledTimes(1);

		const unauthorized = vi.fn(async () => {
			throw new Anthropic.APIError(401, { type: 'error' }, 'Unauthorized', new Headers());
		});
		await expect(
			generateStructured(
				request,
				{
					provider: 'anthropic',
					providers: {
						anthropic: createAnthropicProvider({ client: { messages: { create: unauthorized } } })
					}
				},
				{ sleep: noSleep }
			)
		).rejects.toMatchObject({ kind: 'http', status: 401 });
		expect(unauthorized).toHaveBeenCalledTimes(1);
	});
});

describe('enrichment facts', () => {
	it('trims text, clamps confidence and keeps only web links for link fields', () => {
		const facts = normalizeFacts({
			offers: [
				{
					label: ' Fee ',
					amount: 20,
					currency: 'USD',
					priceText: '',
					notes: '',
					confidence: 1.7
				},
				{ label: '', amount: null, currency: '', priceText: '', notes: '', confidence: 0.5 }
			],
			people: [{ name: '', role: 'Host', affiliation: '', confidence: 0.4 }],
			locationParts: {
				name: '',
				street: '',
				city: '',
				state: '',
				postalCode: '',
				country: 'US',
				confidence: 0.2
			},
			fieldSuggestions: [
				{ field: 'registration_url', value: 'javascript:alert(1)', confidence: 0.9, reason: '' },
				{
					field: 'application_url',
					value: 'https://example.org/apply',
					confidence: -1,
					reason: ''
				},
				{ field: 'funder_name', value: '', confidence: 0.9, reason: '' }
			],
			conflicts: [],
			notes: ['', ' kept ']
		});
		expect(facts.offers).toEqual([
			{ label: 'Fee', amount: 20, currency: 'USD', priceText: null, notes: null, confidence: 1 }
		]);
		expect(facts.people).toEqual([]);
		expect(facts.locationParts).toBeNull();
		expect(facts.fieldSuggestions).toEqual([
			{ field: 'application_url', value: 'https://example.org/apply', confidence: 0, reason: null }
		]);
		expect(facts.notes).toEqual(['kept']);
	});

	it('flags links that only AI enrichment supplied', () => {
		const record = {
			coil: 'events',
			title: 'Gathering',
			description: 'A community gathering with enough description text to pass checks.',
			image_url: 'https://example.org/image.jpg',
			organization_name: 'Org',
			start_date: '2026-12-10',
			location_name: 'Hall'
		} as unknown as NormalizedRecord;
		const flags = computeQualityFlags(record, {}, [], {
			aiFilledFields: ['cost', 'registration_url']
		});
		expect(flags).toContainEqual(
			expect.objectContaining({ code: 'ai_suggested_link', field: 'registration_url' })
		);
		expect(flags.some((flag) => flag.field === 'cost')).toBe(false);
	});
});

describe('timeouts and retry-after', () => {
	it('retries an OpenAI reply whose body times out while being read', async () => {
		clearLlmEnv();
		let calls = 0;
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				calls += 1;
				if (calls === 1) {
					return {
						ok: true,
						status: 200,
						headers: new Headers(),
						json: async () => {
							throw new DOMException('The operation timed out.', 'TimeoutError');
						}
					} as unknown as Response;
				}
				return new Response(JSON.stringify({ output_text: '{"title":"ok","amount":null}' }), {
					status: 200
				});
			})
		);
		const sleep = vi.fn(noSleep);
		const result = await generateStructured(
			request,
			{ provider: 'openai', providers: { openai: createOpenAiProvider({ apiKey: 'k' }) } },
			{ sleep }
		);
		expect(result.data).toEqual({ title: 'ok', amount: null });
		expect(calls).toBe(2);
		expect(sleep).toHaveBeenCalledTimes(1);
	});

	it('waits the full retry-after up to a minute, and gives up on longer ones', async () => {
		clearLlmEnv();
		const replies = [
			new Response('busy', { status: 429, headers: { 'retry-after': '45' } }),
			new Response(JSON.stringify({ output_text: '{"title":"ok","amount":null}' }), { status: 200 })
		];
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => replies.shift())
		);
		const sleep = vi.fn(noSleep);
		const providers = { openai: createOpenAiProvider({ apiKey: 'k' }) };
		await generateStructured(request, { provider: 'openai', providers }, { sleep });
		expect(sleep.mock.calls[0]?.[0]).toBe(45_000);

		const slow = vi.fn(
			async () => new Response('busy', { status: 429, headers: { 'retry-after': '120' } })
		);
		vi.stubGlobal('fetch', slow);
		const noWait = vi.fn(noSleep);
		await expect(
			generateStructured(request, { provider: 'openai', providers }, { sleep: noWait })
		).rejects.toMatchObject({ kind: 'rate_limited', retryAfterMs: 120_000 });
		expect(slow).toHaveBeenCalledTimes(1);
		expect(noWait).not.toHaveBeenCalled();
	});

	it('times out a Claude call that stalls after the response starts', async () => {
		clearLlmEnv();
		let calls = 0;
		const create = vi.fn(
			(_body: unknown, options?: { timeout?: number; signal?: AbortSignal }) =>
				new Promise<Anthropic.Message>((resolve, reject) => {
					calls += 1;
					if (calls > 1) return resolve(claudeMessage());
					// Never settles on its own, like a body that stops arriving.
					options?.signal?.addEventListener('abort', () =>
						reject(new DOMException('This operation was aborted', 'AbortError'))
					);
				})
		);
		const sleep = vi.fn(noSleep);
		const result = await generateStructured(
			{ ...request, timeoutMs: 20 },
			{
				provider: 'anthropic',
				providers: {
					anthropic: createAnthropicProvider({
						client: { messages: { create } as unknown as AnthropicMessagesClient['messages'] }
					})
				}
			},
			{ sleep }
		);
		expect(result.data).toEqual({ title: 'hello', amount: null });
		expect(create).toHaveBeenCalledTimes(2);
		expect(sleep).toHaveBeenCalledTimes(1);
	});

	it('keeps the HTTP status when a Claude error body stalls past the deadline', async () => {
		clearLlmEnv();
		const create = vi.fn(
			(_body: unknown, options?: { timeout?: number; signal?: AbortSignal }) =>
				new Promise<Anthropic.Message>((_resolve, reject) => {
					// The SDK still throws the rate-limit error after the aborted body read.
					options?.signal?.addEventListener('abort', () =>
						reject(
							new Anthropic.APIError(
								429,
								{ type: 'error' },
								'Rate limited',
								new Headers({ 'retry-after': '120' })
							)
						)
					);
				})
		);
		const sleep = vi.fn(noSleep);
		await expect(
			generateStructured(
				{ ...request, timeoutMs: 20 },
				{
					provider: 'anthropic',
					providers: {
						anthropic: createAnthropicProvider({
							client: { messages: { create } as unknown as AnthropicMessagesClient['messages'] }
						})
					}
				},
				{ sleep }
			)
		).rejects.toMatchObject({ kind: 'rate_limited', status: 429, retryAfterMs: 120_000 });
		expect(create).toHaveBeenCalledTimes(1);
		expect(sleep).not.toHaveBeenCalled();
	});
});
