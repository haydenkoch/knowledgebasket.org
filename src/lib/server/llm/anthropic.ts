import Anthropic from '@anthropic-ai/sdk';
import { toAnthropicSchema } from './schema';
import {
	LlmError,
	isRetryableStatus,
	parseRetryAfter,
	type LlmProvider,
	type RawStructuredReply,
	type StructuredRequest
} from './types';

export const ANTHROPIC_DEFAULT_MODEL = 'claude-haiku-5-5';
const DEFAULT_MAX_OUTPUT_TOKENS = 4096;

/** The slice of the SDK client this provider uses, so tests can pass a fake. */
export type AnthropicMessagesClient = {
	messages: {
		create(
			body: Anthropic.MessageCreateParamsNonStreaming,
			options?: { timeout?: number; signal?: AbortSignal }
		): Promise<Anthropic.Message>;
	};
};

/** Claude through the Messages API with structured outputs (output_config.format). */
export function createAnthropicProvider(
	options: { apiKey?: string; client?: AnthropicMessagesClient; defaultModel?: string } = {}
): LlmProvider {
	const apiKey = options.apiKey ?? process.env.ANTHROPIC_API_KEY?.trim();
	let client = options.client ?? null;

	return {
		name: 'anthropic',
		defaultModel: options.defaultModel ?? ANTHROPIC_DEFAULT_MODEL,
		async generate(request) {
			if (!client) {
				if (!apiKey) throw new LlmError('not_configured', 'ANTHROPIC_API_KEY is not configured');
				// Retries happen in generateStructured so both providers back off the same way.
				client = new Anthropic({ apiKey, maxRetries: 0 });
			}
			return callMessagesApi(client, request);
		}
	};
}

async function callMessagesApi(
	client: AnthropicMessagesClient,
	request: StructuredRequest & { model: string }
): Promise<RawStructuredReply> {
	const outputConfig: Anthropic.OutputConfig = {
		format: { type: 'json_schema', schema: toAnthropicSchema(request.schema) }
	};
	if (request.effort && supportsEffort(request.model)) outputConfig.effort = request.effort;

	// The SDK's own timeout stops counting once response headers arrive, so a
	// slow body could hang. This signal covers the whole call, body included.
	const deadline = request.timeoutMs ? AbortSignal.timeout(request.timeoutMs) : undefined;
	let message: Anthropic.Message;
	try {
		message = await client.messages.create(
			{
				model: request.model,
				max_tokens: request.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
				system: request.instructions,
				messages: [{ role: 'user', content: request.input }],
				output_config: outputConfig
			},
			request.timeoutMs ? { timeout: request.timeoutMs, signal: deadline } : undefined
		);
	} catch (error) {
		// An HTTP error whose body read hit the deadline still carries its
		// status and retry-after, so classify it as that error, not a timeout.
		const httpError = error instanceof Anthropic.APIError && typeof error.status === 'number';
		if (deadline?.aborted && !httpError) {
			throw new LlmError('timeout', `Claude ${request.task} timed out`, {
				retryable: true,
				cause: error
			});
		}
		throw toLlmError(error, request.task);
	}

	if (message.stop_reason === 'refusal') {
		throw new LlmError('refusal', `Claude declined the ${request.task}`);
	}
	if (
		message.stop_reason === 'max_tokens' ||
		message.stop_reason === 'model_context_window_exceeded'
	) {
		throw new LlmError('truncated', `Claude ${request.task} ran out of output tokens`);
	}

	const text = message.content
		.filter((block): block is Anthropic.TextBlock => block.type === 'text')
		.map((block) => block.text)
		.join('');
	if (!text.trim()) {
		throw new LlmError('invalid_output', `Claude ${request.task} reply had no text`, {
			retryable: true
		});
	}

	return {
		text,
		model: message.model ?? request.model,
		usage: {
			inputTokens: message.usage?.input_tokens ?? null,
			outputTokens: message.usage?.output_tokens ?? null
		}
	};
}

/** Effort is accepted by the Claude 5 family, Opus 4.5 and later 4.x models, and Sonnet 4.6. */
export function supportsEffort(model: string) {
	return /^claude-(?:(?:opus|sonnet|haiku|fable|mythos)-5|opus-4-[5-9]|sonnet-4-6)/i.test(model);
}

function toLlmError(error: unknown, task: string): LlmError {
	if (error instanceof Anthropic.APIConnectionTimeoutError) {
		return new LlmError('timeout', `Claude ${task} timed out`, { retryable: true, cause: error });
	}
	if (error instanceof Anthropic.APIConnectionError) {
		return new LlmError('http', `Claude ${task} could not connect`, {
			retryable: true,
			cause: error
		});
	}
	if (error instanceof Anthropic.APIError && typeof error.status === 'number') {
		const retryAfter =
			error.headers && typeof error.headers.get === 'function'
				? error.headers.get('retry-after')
				: null;
		return new LlmError(
			error.status === 429 ? 'rate_limited' : 'http',
			`Claude ${task} failed with HTTP ${error.status}`,
			{
				retryable: isRetryableStatus(error.status),
				status: error.status,
				retryAfterMs: parseRetryAfter(retryAfter),
				cause: error
			}
		);
	}
	if (error instanceof LlmError) return error;
	return new LlmError('http', `Claude ${task} failed`, { retryable: false, cause: error });
}
