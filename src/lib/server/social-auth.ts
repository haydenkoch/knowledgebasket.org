export const GOOGLE_PROVIDER_ID = 'google';

const GOOGLE_COMPLETE_PATH = '/auth/google/complete';

const REDIRECT_BASE = 'http://redirect.invalid';

/**
 * Returns a same-origin path to send the user to, or `fallback`. Browsers read
 * `\` as `/` and drop tabs and newlines, so `/\evil.com` or `/\t/evil.com` act
 * like `//evil.com`; resolving against a placeholder origin catches those and
 * any other form that would leave the site.
 */
export function safeRedirectPath(redirectTo: string | null | undefined, fallback = '/'): string {
	if (!redirectTo || !redirectTo.startsWith('/')) return fallback;
	// eslint-disable-next-line no-control-regex
	if (/[\\\u0000-\u001f\u007f]/.test(redirectTo)) return fallback;
	let url: URL;
	try {
		url = new URL(redirectTo, REDIRECT_BASE);
	} catch {
		return fallback;
	}
	if (url.origin !== REDIRECT_BASE || url.pathname.startsWith('//')) return fallback;
	return `${url.pathname}${url.search}${url.hash}`;
}

export function buildGoogleCompletionURL(next: string): string {
	const params = new URLSearchParams({ next });
	return `${GOOGLE_COMPLETE_PATH}?${params.toString()}`;
}

export function buildGoogleErrorURL(basePath: string): string {
	const params = new URLSearchParams({ google: 'error' });
	return `${basePath}?${params.toString()}`;
}

export function buildGoogleLinkedURL(basePath: string): string {
	const params = new URLSearchParams({ google: 'linked' });
	return `${basePath}?${params.toString()}`;
}

export function buildGoogleSignInTargets(options: {
	next: string;
	newUserNext: string;
	errorPath: string;
}) {
	return {
		callbackURL: buildGoogleCompletionURL(options.next),
		newUserCallbackURL: buildGoogleCompletionURL(options.newUserNext),
		errorCallbackURL: buildGoogleErrorURL(options.errorPath)
	};
}

export function buildGoogleLinkTargets(options: { next: string; errorPath: string }) {
	return {
		callbackURL: buildGoogleCompletionURL(options.next),
		errorCallbackURL: buildGoogleErrorURL(options.errorPath)
	};
}

export function getGoogleAuthErrorMessage(errorCode: string | null | undefined): string {
	switch (errorCode) {
		case 'account_not_linked':
			return 'An account with this email already exists. Sign in with your email and password, then connect Google from account settings.';
		case "email_doesn't_match":
			return 'That Google account uses a different email address than this Knowledge Basket account.';
		case 'account_already_linked_to_different_user':
			return 'That Google account is already linked to another Knowledge Basket account.';
		case 'unable_to_link_account':
			return 'We could not finish linking your Google account. Please try again.';
		case 'email_not_found':
			return 'Google did not return an email address for that account.';
		case 'oauth_provider_not_found':
		case 'provider_not_found':
			return 'Google sign-in is not configured for this environment yet.';
		case 'invalid_code':
		case 'no_code':
			return 'Google sign-in expired or was interrupted. Please try again.';
		case 'unable_to_get_user_info':
			return 'We could not read your Google profile. Please try again.';
		case 'signup_disabled':
			return 'Google sign-up is currently unavailable.';
		default:
			return 'We could not complete Google sign-in. Please try again.';
	}
}
