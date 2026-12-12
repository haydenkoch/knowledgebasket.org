import type { JsonSchema } from './types';

/**
 * Checks a value against the JSON Schema subset the providers share: type
 * (single or array), properties, required, additionalProperties: false, items,
 * enum and anyOf. Returns the problems found, empty when the value matches.
 * Constrained decoding should already guarantee a match; this catches refusals,
 * truncation and provider drift before bad data reaches the pipeline.
 */
export function validateAgainstSchema(value: unknown, schema: JsonSchema, path = '$'): string[] {
	if (Array.isArray(schema.anyOf)) {
		const branches = schema.anyOf as JsonSchema[];
		const matches = branches.some(
			(branch) => validateAgainstSchema(value, branch, path).length === 0
		);
		return matches ? [] : [`${path} matches none of the allowed shapes`];
	}

	if (Array.isArray(schema.enum) && !schema.enum.includes(value as never)) {
		return [`${path} is not one of the allowed values`];
	}

	const types = schemaTypes(schema);
	if (types.length > 0 && !types.some((type) => matchesType(value, type))) {
		return [`${path} should be ${types.join(' or ')}`];
	}

	const problems: string[] = [];

	if (isPlainObject(value) && isPlainObject(schema.properties)) {
		const properties = schema.properties as Record<string, JsonSchema>;
		const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
		for (const key of required) {
			if (!(key in value)) problems.push(`${path}.${key} is missing`);
		}
		for (const [key, entry] of Object.entries(value)) {
			const propertySchema = properties[key];
			if (propertySchema) {
				problems.push(...validateAgainstSchema(entry, propertySchema, `${path}.${key}`));
			} else if (schema.additionalProperties === false) {
				problems.push(`${path}.${key} is not allowed`);
			}
		}
	}

	if (Array.isArray(value) && isPlainObject(schema.items)) {
		value.forEach((entry, index) => {
			problems.push(
				...validateAgainstSchema(entry, schema.items as JsonSchema, `${path}[${index}]`)
			);
		});
	}

	return problems;
}

/**
 * Rewrites nullable type arrays (`type: ['string', 'null']`) as
 * `anyOf: [{ type: 'string' }, { type: 'null' }]`, which Claude's structured
 * outputs accept. Other keywords are copied as they are.
 */
export function toAnthropicSchema(schema: JsonSchema): JsonSchema {
	const next: JsonSchema = {};
	for (const [key, value] of Object.entries(schema)) {
		if (key === 'properties' && isPlainObject(value)) {
			next.properties = Object.fromEntries(
				Object.entries(value).map(([name, entry]) => [name, toAnthropicSchema(entry as JsonSchema)])
			);
		} else if (key === 'items' && isPlainObject(value)) {
			next.items = toAnthropicSchema(value as JsonSchema);
		} else if ((key === 'anyOf' || key === 'allOf') && Array.isArray(value)) {
			next[key] = value.map((entry) => toAnthropicSchema(entry as JsonSchema));
		} else {
			next[key] = value;
		}
	}

	if (Array.isArray(next.type)) {
		const types = next.type as string[];
		const nonNull = types.filter((type) => type !== 'null');
		if (types.includes('null') && nonNull.length === 1) {
			const { type: _type, ...rest } = next;
			void _type;
			return { anyOf: [{ ...rest, type: nonNull[0] }, { type: 'null' }] };
		}
	}
	return next;
}

/** Counts properties whose schema allows more than one type, a limit Claude enforces. */
export function countUnionTypes(schema: JsonSchema): number {
	let count =
		Array.isArray(schema.anyOf) || (Array.isArray(schema.type) && schema.type.length > 1) ? 1 : 0;
	if (isPlainObject(schema.properties)) {
		for (const entry of Object.values(schema.properties))
			count += countUnionTypes(entry as JsonSchema);
	}
	if (isPlainObject(schema.items)) count += countUnionTypes(schema.items as JsonSchema);
	if (Array.isArray(schema.anyOf)) {
		for (const entry of schema.anyOf) count += countUnionTypes(entry as JsonSchema);
	}
	return count;
}

function schemaTypes(schema: JsonSchema): string[] {
	if (typeof schema.type === 'string') return [schema.type];
	if (Array.isArray(schema.type))
		return schema.type.filter((t): t is string => typeof t === 'string');
	return [];
}

function matchesType(value: unknown, type: string) {
	switch (type) {
		case 'null':
			return value === null;
		case 'string':
			return typeof value === 'string';
		case 'number':
			return typeof value === 'number' && Number.isFinite(value);
		case 'integer':
			return typeof value === 'number' && Number.isInteger(value);
		case 'boolean':
			return typeof value === 'boolean';
		case 'array':
			return Array.isArray(value);
		case 'object':
			return isPlainObject(value);
		default:
			return true;
	}
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
