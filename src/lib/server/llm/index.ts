import { createAnthropicProvider } from './anthropic';
import { createOpenAiProvider } from './openai';
import { validateAgainstSchema } from './schema';
import {
	LlmError,
	type LlmProvider,
	type LlmProviderName,
	type StructuredRequest,
	type StructuredResult
} from './types';

export { LlmError } from './types';
export type { LlmProviderName, StructuredRequest, StructuredResult } from './types';

const PROVIDER_NAMES: readonly LlmProviderName[] = ['openai', 'anthropic'];
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_ATTEMPTS = 3;
const MAX_BACKOFF_MS = 20_000;
/** A provider asking for a longer pause than this fails the call instead of waiting. */
const MAX_RETRY_AFTER_MS = 60_000;

export interface LlmSelection {
	/** A provider named in source config or by the caller. */
	provider?: string | null;
	/** A model named in source config or by the caller. */
	model?: string | null;
}

export interface ResolvedLlm {
	provider: LlmProviderName;
	model: string;
	configured: boolean;
}

/** Which provider a model id belongs to, when the prefix says. */
export function inferProviderFromModel(model: string | null | undefined): LlmProviderName | null {
	const value = model?.trim().toLowerCase();
	if (!value) return null;
	if (value.startsWith('claude-')) return 'anthropic';
	if (/^(gpt-|chatgpt-|o\d|ft:gpt-|ft:o\d)/.test(value)) return 'openai';
	return null;
}

/**
 * Picks the provider and model for a call. Provider: an explicit choice, then
 * LLM_PROVIDER, then the model's prefix, then whichever API key is set (OpenAI
 * first, which was the only provider before). LLM_PROVIDER=none turns AI off.
 * Model: the caller's, then LLM_MODEL, then OPENAI_INGESTION_MODEL for OpenAI,
 * then the provider default. A model belonging to the other provider is skipped.
 */
export function resolveLlm(selection: LlmSelection = {}): ResolvedLlm | null {
	const envProvider = process.env.LLM_PROVIDER?.trim().toLowerCase();
	if (envProvider === 'none' || envProvider === 'off') return null;

	const provider =
		asProviderName(selection.provider) ??
		asProviderName(envProvider) ??
		inferProviderFromModel(selection.model) ??
		inferProviderFromModel(process.env.LLM_MODEL) ??
		(hasKey('openai') ? 'openai' : hasKey('anthropic') ? 'anthropic' : null);
	if (!provider) return null;

	const candidates = [
		selection.model,
		process.env.LLM_MODEL,
		provider === 'openai' ? process.env.OPENAI_INGESTION_MODEL : null
	];
	const model =
		candidates
			.map((entry) => entry?.trim())
			.find((entry): entry is string => {
				if (!entry) return false;
				const owner = inferProviderFromModel(entry);
				return owner === null || owner === provider;
			}) ?? getProvider(provider).defaultModel;

	return { provider, model, configured: hasKey(provider) };
}

/** True when a provider can be resolved and its API key is set. */
export function isLlmConfigured(selection: LlmSelection = {}) {
	return resolveLlm(selection)?.configured === true;
}

/**
 * Asks the resolved provider for JSON matching `request.schema`, then parses and
 * validates it. Retries rate limits, timeouts and server errors with backoff
 * (or the provider's retry-after, up to a minute), and a reply that fails
 * validation once. Throws LlmError otherwise.
 */
export async function generateStructured<T>(
	request: StructuredRequest,
	selection: LlmSelection & { providers?: Partial<Record<LlmProviderName, LlmProvider>> } = {},
	runtime: { sleep?: (ms: number) => Promise<void> } = {}
): Promise<StructuredResult<T>> {
	const resolved = resolveLlm({
		provider: selection.provider,
		model: request.model ?? selection.model
	});
	if (!resolved) {
		throw new LlmError('not_configured', 'No AI provider is configured');
	}
	const provider = selection.providers?.[resolved.provider] ?? getProvider(resolved.provider);
	const sleep = runtime.sleep ?? defaultSleep;
	const call = {
		...request,
		model: resolved.model,
		timeoutMs: request.timeoutMs ?? DEFAULT_TIMEOUT_MS
	};

	let invalidRetried = false;
	let lastError: LlmError | null = null;
	for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
		try {
			const reply = await provider.generate(call);
			const data = parseAndValidate<T>(reply.text, request);
			return { data, provider: provider.name, model: reply.model, usage: reply.usage };
		} catch (error) {
			const llmError =
				error instanceof LlmError
					? error
					: new LlmError('http', `${provider.name} ${request.task} failed`, { cause: error });
			lastError = llmError;

			const canRetry =
				attempt < MAX_ATTEMPTS &&
				(llmError.kind === 'invalid_output' ? !invalidRetried : llmError.retryable);
			const tooLong = llmError.retryAfterMs != null && llmError.retryAfterMs > MAX_RETRY_AFTER_MS;
			if (!canRetry || tooLong) throw llmError;
			if (llmError.kind === 'invalid_output') {
				invalidRetried = true;
				continue;
			}
			await sleep(backoffMs(attempt, llmError.retryAfterMs));
		}
	}
	throw lastError ?? new LlmError('http', `${request.task} failed`);
}

function parseAndValidate<T>(text: string, request: StructuredRequest): T {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch (error) {
		throw new LlmError('invalid_output', `${request.task} reply was not valid JSON`, {
			retryable: true,
			cause: error
		});
	}
	const problems = validateAgainstSchema(parsed, request.schema);
	if (problems.length > 0) {
		throw new LlmError(
			'invalid_output',
			`${request.task} reply did not match the schema: ${problems.slice(0, 3).join('; ')}`,
			{ retryable: true }
		);
	}
	return parsed as T;
}

function backoffMs(attempt: number, retryAfterMs: number | null) {
	// Honor the provider's requested pause in full; retrying sooner fails again.
	if (retryAfterMs != null) return retryAfterMs;
	const base = 500 * 2 ** (attempt - 1);
	return Math.min(base + Math.floor(Math.random() * base), MAX_BACKOFF_MS);
}

function defaultSleep(ms: number) {
	return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function asProviderName(value: string | null | undefined): LlmProviderName | null {
	const normalized = value?.trim().toLowerCase();
	if (normalized === 'claude') return 'anthropic';
	return PROVIDER_NAMES.find((name) => name === normalized) ?? null;
}

function hasKey(provider: LlmProviderName) {
	const key = provider === 'openai' ? process.env.OPENAI_API_KEY : process.env.ANTHROPIC_API_KEY;
	return Boolean(key?.trim());
}

let cachedAnthropic: { key: string; provider: LlmProvider } | null = null;

/** OpenAI is plain fetch and cheap to build; the Claude SDK client is reused while the key is unchanged. */
function getProvider(name: LlmProviderName): LlmProvider {
	if (name === 'openai') return createOpenAiProvider();
	const key = process.env.ANTHROPIC_API_KEY?.trim() ?? '';
	if (cachedAnthropic?.key !== key) {
		cachedAnthropic = { key, provider: createAnthropicProvider() };
	}
	return cachedAnthropic.provider;
}
