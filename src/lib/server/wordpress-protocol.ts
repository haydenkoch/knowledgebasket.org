import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export function safeWordPressReturnPath(value: string | null): string {
	if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\x00-\x20]/.test(value))
		return '/account';
	try {
		const url = new URL(value, 'https://frontend.invalid');
		return url.origin === 'https://frontend.invalid'
			? url.pathname + url.search + url.hash
			: '/account';
	} catch {
		return '/account';
	}
}

export function createWordPressLoginState(returnTo: string | null) {
	const verifier = randomBytes(32).toString('base64url');
	return {
		state: randomBytes(32).toString('hex'),
		verifier,
		challenge: createHash('sha256').update(verifier).digest('base64url'),
		returnTo: safeWordPressReturnPath(returnTo),
		createdAt: Date.now()
	};
}

export function matchesWordPressState(actual: string | null, expected: string): boolean {
	if (!actual || !/^[a-f0-9]{64}$/.test(actual) || !/^[a-f0-9]{64}$/.test(expected)) return false;
	return timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

export function signWordPressRequest(
	route: string,
	body: string,
	secret: string,
	timestamp: string,
	nonce: string
) {
	if (secret.length < 32)
		throw new Error('WordPress service secret must be at least 32 characters.');
	return createHmac('sha256', secret)
		.update(`POST\n${route}\n${timestamp}\n${nonce}\n${body}`)
		.digest('hex');
}
