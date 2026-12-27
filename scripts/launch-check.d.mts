// Types for the names tests import from launch-check.mjs. With this file beside the script,
// the app's strict type check reads these declarations and not the script's plain JavaScript.

export interface LaunchCheckOptions {
	baseUrl: string;
	insecure: boolean;
	expectPlatform: string;
	maxPages: number;
	concurrency: number;
	timeoutMs: number;
	forbid: RegExp[];
	hidden: string[];
	search: string[];
	pdf: string | null;
	oldLinks: string[];
	json: string | null;
	help: boolean;
}

export interface PrivacyPattern {
	name: string;
	key?: string;
	regex?: RegExp;
	exemptCoils?: string[];
	onlyCoil?: string;
}

export interface PrivacyHit {
	url: string;
	pattern: string;
	sample: string;
	severity: string;
	fingerprint: string;
}

export type GuardOutcome = 'blocked' | 'open';
export type GuardVerdict = 'guard' | 'later' | 'open';

export const USAGE: string;
export class UsageError extends Error {}
export const INTERNAL_ITEM_FIELDS: string[];
export const INTERNAL_FIELDS_BY_KIND: Record<string, string[]>;
export const ADMIN_PROBE_PATHS: string[];

export function parseArgs(
	argv: string[],
	env?: Record<string, string | undefined>
): LaunchCheckOptions;
export function sitemapUrls(
	xml: string,
	baseOrigin?: string
): { pages: string[]; sitemaps: string[]; foreignOrigins: string[] };
export function dataUrlFor(pageUrl: string): string;
export function maskSample(value: unknown): string;
export function defaultPrivacyPatterns(forbid?: RegExp[]): PrivacyPattern[];
export function scanPrivacy(body: string, url: string, patterns: PrivacyPattern[]): PrivacyHit[];
export function summarize(results: { status: string }[]): {
	passed: number;
	failed: number;
	warnings: number;
	skipped: number;
	exitCode: number;
};
export function percentile(values: number[], p: number): number;
export function sameOriginLinks(
	html: string,
	pageUrl: string,
	tag?: string,
	attr?: string
): string[];
export function legacyStorageUrls(body: string, baseOrigin: string): string[];
export function wrongHostUrls(body: string, baseOrigin: string): string[];
export function adminPathVariants(path: string): { name: string; path: string }[];
export function guardOutcome(
	status: number,
	location: string | null | undefined,
	body: string,
	isData: boolean
): GuardOutcome;
export function guardVerdict(
	plainPath: string,
	status: number,
	location: string | null | undefined,
	body: string,
	isData: boolean
): GuardVerdict;
