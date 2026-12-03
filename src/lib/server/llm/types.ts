export type LlmProviderName = 'openai' | 'anthropic';

export type LlmEffort = 'low' | 'medium' | 'high';

/** A JSON Schema object. The providers accept a subset; see schema.ts. */
export type JsonSchema = Record<string, unknown>;

export interface StructuredRequest {
	/** Short name for the call, used as the schema name and in error messages. */
	task: string;
	/** System-level instructions. */
	instructions: string;
	/** The material to work on, usually JSON. */
	input: string;
	/** JSON Schema the reply must match. Write it in the strict style: every property required, no extra properties. */
	schema: JsonSchema;
	model?: string;
	maxOutputTokens?: number;
	timeoutMs?: number;
	effort?: LlmEffort;
}

export interface LlmUsage {
	inputTokens: number | null;
	outputTokens: number | null;
}

export interface StructuredResult<T> {
	data: T;
	provider: LlmProviderName;
	model: string;
	usage: LlmUsage;
}

/** What a provider returns before parsing and validation. */
export interface RawStructuredReply {
	text: string;
	model: string;
	usage: LlmUsage;
}

export interface LlmProvider {
	name: LlmProviderName;
	defaultModel: string;
	generate(request: StructuredRequest & { model: string }): Promise<RawStructuredReply>;
}

export type LlmErrorKind =
	| 'not_configured'
	| 'timeout'
	| 'rate_limited'
	| 'http'
	| 'refusal'
	| 'truncated'
	| 'invalid_output';

export class LlmError extends Error {
	readonly kind: LlmErrorKind;
	readonly retryable: boolean;
	readonly status: number | null;
	readonly retryAfterMs: number | null;

	constructor(
		kind: LlmErrorKind,
		message: string,
		options: {
			retryable?: boolean;
			status?: number | null;
			retryAfterMs?: number | null;
			cause?: unknown;
		} = {}
	) {
		super(message, options.cause === undefined ? undefined : { cause: options.cause });
		this.name = 'LlmError';
		this.kind = kind;
		this.retryable = options.retryable ?? false;
		this.status = options.status ?? null;
		this.retryAfterMs = options.retryAfterMs ?? null;
	}
}

/** Retry server errors, rate limits, timeouts and dropped connections; not client errors. */
export function isRetryableStatus(status: number) {
	return status === 408 || status === 409 || status === 429 || status >= 500;
}

export function parseRetryAfter(value: string | null | undefined): number | null {
	if (!value) return null;
	const seconds = Number(value);
	if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
	const date = Date.parse(value);
	if (Number.isFinite(date)) return Math.max(0, date - Date.now());
	return null;
}
