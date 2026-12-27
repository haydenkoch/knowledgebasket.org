#!/usr/bin/env node
/**
 * Mail settings check for each Worker environment, run by `pnpm check:deploy`.
 *
 *   node scripts/check-deploy-mail.mjs [config ...]   (default: both wrangler configs)
 *
 * A Worker environment with a `send_email` binding needs ORIGIN (links in the mail) and
 * EMAIL_FROM (the sender). An environment whose settings live in its config `vars` must
 * set both there, or this check fails. An environment with no config `vars` and
 * `keep_vars` takes them from the Cloudflare dashboard, which this local check cannot
 * read: it lists the names to set there instead. Exit 0 = fine, 1 = a setting is missing.
 */
import { experimental_readRawConfig, unstable_readConfig } from 'wrangler';

const DEFAULT_CONFIGS = ['wrangler.jsonc', 'wrangler.ingestion.jsonc'];
const MAIL_VARS = ['ORIGIN', 'EMAIL_FROM'];

function problem(name, value) {
	if (typeof value !== 'string' || !value.trim()) return `${name} is not set`;
	if (name === 'ORIGIN' && !/^https:\/\/[^/]+$/.test(value.trim())) {
		return `ORIGIN must be an https origin with no path (${value})`;
	}
	if (name === 'EMAIL_FROM' && !/^[^@\s]+@[^@\s]+\.[^@\s.]+$/.test(value.trim())) {
		return `EMAIL_FROM is not an email address (${value})`;
	}
	if (name === 'EMAIL_FROM' && /\.invalid$/i.test(value.trim())) {
		return `EMAIL_FROM is a placeholder (${value})`;
	}
	return null;
}

let failed = false;
const dashboard = [];

for (const file of process.argv.length > 2 ? process.argv.slice(2) : DEFAULT_CONFIGS) {
	const { rawConfig } = experimental_readRawConfig({ config: file });
	for (const env of [undefined, ...Object.keys(rawConfig.env ?? {})]) {
		const config = unstable_readConfig({ config: file, env }, { hideWarnings: true });
		const label = `${config.name} (${file}${env ? `, env ${env}` : ''})`;
		if (!config.send_email?.length) {
			console.log(`ok    ${label}: has no send_email binding, so sends no mail`);
			continue;
		}
		const vars = config.vars ?? {};
		if (!Object.keys(vars).length && config.keep_vars) {
			dashboard.push(`${config.name}: ${MAIL_VARS.join(', ')}`);
			console.log(`check ${label}: sends mail; ${MAIL_VARS.join(' and ')} come from the dashboard`);
			continue;
		}
		const problems = MAIL_VARS.map((name) => problem(name, vars[name])).filter(Boolean);
		if (problems.length) {
			failed = true;
			console.error(`FAIL  ${label}: sends mail, but ${problems.join('; ')}`);
		} else {
			console.log(`ok    ${label}: sends mail from ${vars.EMAIL_FROM}`);
		}
	}
}

if (dashboard.length) {
	console.log('\nSet these in the Cloudflare dashboard before deploying (not checked here):');
	for (const line of dashboard) console.log(`  ${line}`);
}
if (failed) {
	console.error(
		'\nA Worker that sends mail is missing ORIGIN or EMAIL_FROM. Add them to its vars.'
	);
	process.exit(1);
}
