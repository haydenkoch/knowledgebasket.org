import {
	LlmError,
	isRetryableStatus,
	parseRetryAfter,
	type LlmProvider,
	type RawStructuredReply,
	type StructuredRequest
} from './types';

export const OPENAI_DEFAULT_MODEL = 'gpt-5-mini';
const DEFAULT_ENDPOINT = 'https://api.openai.com/v1/responses';

/** OpenAI through the Responses API with strict JSON-schema output. */
export function createOpenAiProvider(
	options: { apiKey?: string; endpoint?: string; defaultModel?: string } = {}
): LlmProvider {
	const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY?.trim();
	const endpoint =
		options.endpoint ?? (process.env.OPENAI_RESPONSES_URL?.trim() || DEFAULT_ENDPOINT);

	return {
		name: 'openai',
		defaultModel: options.defaultModel ?? OPENAI_DEFAULT_MODEL,
		async generate(request) {
			if (!apiKey) throw new LlmError('not_configured', 'OPENAI_API_KEY is not configured');
			return callResponsesApi(endpoint, apiKey, request);
		}
	};
}

async function callResponsesApi(
	endpoint: string,
	apiKey: string,
	request: StructuredRequest & { model: string }
): Promise<RawStructuredReply> {
	const body: Record<string, unknown> = {
		model: request.model,
		store: false,
		instructions: request.instructions,
		input: request.input,
		text: {
			format: {
				type: 'json_schema',
				name: schemaName(request.task),
				strict: true,
				schema: request.schema
			}
		}
	};
	if (request.maxOutputTokens) body.max_output_tokens = request.maxOutputTokens;
	if (request.effort && supportsReasoningEffort(request.model)) {
		body.reasoning = { effort: request.effort };
	}

	const signal = request.timeoutMs ? AbortSignal.timeout(request.timeoutMs) : undefined;
	let response: Response;
	let payload: Record<string, unknown>;
	try {
		response = await fetch(endpoint, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
			body: JSON.stringify(body),
			signal
		});
		if (!response.ok) {
			const retryAfterMs = parseRetryAfter(response.headers?.get?.('retry-after'));
			// Free the connection; the body is not needed.
			await response.body?.cancel().catch(() => {});
			throw new LlmError(
				response.status === 429 ? 'rate_limited' : 'http',
				`OpenAI ${request.task} failed with HTTP ${response.status}`,
				{ retryable: isRetryableStatus(response.status), status: response.status, retryAfterMs }
			);
		}
		// The signal also covers reading the body.
		payload = (await response.json()) as Record<string, unknown>;
	} catch (error) {
		if (error instanceof LlmError) throw error;
		if (
			signal?.aborted ||
			(error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
		) {
			throw new LlmError('timeout', `OpenAI ${request.task} timed out`, {
				retryable: true,
				cause: error
			});
		}
		throw new LlmError('http', `OpenAI ${request.task} failed before a complete reply`, {
			retryable: true,
			cause: error
		});
	}

	return {
		text: extractResponseText(payload, request.task),
		model: typeof payload.model === 'string' ? payload.model : request.model,
		usage: readUsage(payload.usage)
	};
}

/** Pulls the JSON text out of a Responses API reply, or explains why there is none. */
export function extractResponseText(payload: Record<string, unknown>, task = 'request'): string {
	if (payload.status === 'incomplete') {
		const reason = (payload.incomplete_details as { reason?: unknown } | null)?.reason;
		if (reason === 'content_filter') {
			throw new LlmError('refusal', `OpenAI ${task} was stopped by the content filter`);
		}
		throw new LlmError('truncated', `OpenAI ${task} ran out of output tokens`);
	}

	if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
		return payload.output_text;
	}

	const output = Array.isArray(payload.output) ? payload.output : [];
	for (const item of output) {
		if (!item || typeof item !== 'object') continue;
		const content = (item as { content?: unknown }).content;
		if (!Array.isArray(content)) continue;
		for (const entry of content as Array<Record<string, unknown>>) {
			if (entry?.type === 'refusal') {
				throw new LlmError('refusal', `OpenAI declined the ${task}`);
			}
			const text =
				typeof entry?.text === 'string'
					? entry.text
					: typeof (entry?.text as { value?: unknown } | undefined)?.value === 'string'
						? (entry.text as { value: string }).value
						: '';
			if (text.trim()) return text;
		}
	}

	throw new LlmError('invalid_output', `OpenAI ${task} reply had no structured output`, {
		retryable: true
	});
}

/** gpt-5 and the o-series take a reasoning effort; older chat models reject it. */
export function supportsReasoningEffort(model: string) {
	return /^(gpt-5|o\d)/i.test(model);
}

function schemaName(task: string) {
	return task.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'structured_output';
}

function readUsage(usage: unknown) {
	const value = usage && typeof usage === 'object' ? (usage as Record<string, unknown>) : {};
	return {
		inputTokens: typeof value.input_tokens === 'number' ? value.input_tokens : null,
		outputTokens: typeof value.output_tokens === 'number' ? value.output_tokens : null
	};
}
