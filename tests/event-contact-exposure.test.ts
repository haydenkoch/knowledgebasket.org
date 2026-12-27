import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { randomUUID } from 'node:crypto';
import { startDevServer } from './helpers/dev-server';

// End-to-end check that event submitter contact details and staff notes never
// reach public page data, while the funding contact stays public on purpose.
const enabled = Boolean(process.env.DATABASE_URL);
const sql = postgres(process.env.DATABASE_URL ?? 'postgres://kb:kbdev@localhost:5432/kb');
let server: Awaited<ReturnType<typeof startDevServer>>;

const run = randomUUID().slice(0, 8);
const secret = {
	contactEmail: `event-contact-${run}@example.test`,
	contactName: `Event Contact ${run}`,
	contactPhone: `555-01${run.slice(0, 2)}`,
	adminNotes: `staff-note-${run}`
};
const fundingContact = `funding-contact-${run}@example.test`;
const ids = {
	org: randomUUID(),
	venue: randomUUID(),
	event: randomUUID(),
	related: randomUUID(),
	funding: randomUUID(),
	user: randomUUID(),
	account: randomUUID()
};
const slugs = {
	org: `contact-org-${run}`,
	venue: `contact-venue-${run}`,
	event: `contact-event-${run}`,
	related: `contact-related-${run}`,
	funding: `contact-funding-${run}`
};
const email = `saved-${run}@example.test`;
const password = 'smokepass123';

async function seed() {
	const { hashPassword } = await import('../node_modules/better-auth/dist/crypto/password.mjs');
	await sql`insert into organizations (id, slug, name) values (${ids.org}, ${slugs.org}, ${'Contact Org ' + run})`;
	await sql`insert into venues (id, slug, name) values (${ids.venue}, ${slugs.venue}, ${'Contact Venue ' + run})`;
	for (const [id, slug] of [
		[ids.event, slugs.event],
		[ids.related, slugs.related]
	]) {
		await sql`insert into events (id, slug, title, status, start_date, published_at, featured,
				organization_id, venue_id, contact_email, contact_name, contact_phone, admin_notes)
			values (${id}, ${slug}, ${'Contact Event ' + slug}, 'published', now() + interval '2 days', now(),
				true, ${ids.org}, ${ids.venue}, ${secret.contactEmail}, ${secret.contactName},
				${secret.contactPhone}, ${secret.adminNotes})`;
	}
	await sql`insert into funding (id, slug, title, status, published_at, organization_id, contact_email)
		values (${ids.funding}, ${slugs.funding}, ${'Contact Funding ' + run}, 'published', now(),
			${ids.org}, ${fundingContact})`;
	await sql`insert into "user" (id, name, email, email_verified, role, created_at, updated_at)
		values (${ids.user}, 'Saved User', ${email}, true, 'contributor', now(), now())`;
	await sql`insert into account (id, account_id, provider_id, user_id, password, created_at, updated_at)
		values (${ids.account}, ${ids.user}, 'credential', ${ids.user}, ${await hashPassword(password)}, now(), now())`;
	await sql`insert into bookmarks (user_id, item_type, item_id) values (${ids.user}, 'event', ${ids.event})`;
}

async function cleanup() {
	await sql`delete from bookmarks where user_id = ${ids.user}`;
	await sql`delete from account where id = ${ids.account}`;
	await sql`delete from "user" where id = ${ids.user}`;
	await sql`delete from events where id in (${ids.event}, ${ids.related})`;
	await sql`delete from funding where id = ${ids.funding}`;
	await sql`delete from venues where id = ${ids.venue}`;
	await sql`delete from organizations where id = ${ids.org}`;
}

async function signIn(baseUrl: string) {
	const response = await fetch(`${baseUrl}/auth/login?/signIn`, {
		method: 'POST',
		redirect: 'manual',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({ email, password })
	});
	return (response.headers.get('set-cookie') ?? '')
		.split(/,(?=\s*[^;]+=)/)
		.map((part) => part.split(';')[0])
		.join('; ');
}

async function pageData(path: string, cookie?: string) {
	const [pathname, search = ''] = path.split('?');
	const dataPath = `${pathname === '/' ? '' : pathname}/__data.json${search ? `?${search}` : ''}`;
	const response = await fetch(`${server.baseUrl}${dataPath}`, {
		headers: cookie ? { cookie } : undefined
	});
	expect(response.status, path).toBe(200);
	return response.text();
}

describe.runIf(enabled)('event contact details in public page data', () => {
	beforeAll(async () => {
		await cleanup();
		await seed();
		server = await startDevServer(4177);
	});

	afterAll(async () => {
		await server?.stop();
		await cleanup();
		await sql.end({ timeout: 5 });
	});

	it.each([
		['the homepage', '/'],
		['/events', '/events'],
		['the event detail page and related events', `/events/${slugs.event}`],
		['the organization page', `/o/${slugs.org}`],
		['the venue page', `/v/${slugs.venue}`]
	])('leaves event contacts and staff notes out of %s', async (_label, path) => {
		const data = await pageData(path);
		expect(data, 'seeded event is on the page').toContain('Contact Event contact-');
		for (const value of Object.values(secret)) expect(data).not.toContain(value);
	});

	it('includes the related event on the detail page without its contact', async () => {
		const data = await pageData(`/events/${slugs.event}`);
		expect(data).toContain(slugs.related);
	});

	it('leaves event contacts and staff notes out of saved items', async () => {
		const cookie = await signIn(server.baseUrl);
		expect(cookie).toContain('session_token');
		const data = await pageData('/account/saved', cookie);
		expect(data).toContain(slugs.event);
		for (const value of Object.values(secret)) expect(data).not.toContain(value);
	});

	it('keeps the funding contact public on the organization page', async () => {
		const data = await pageData(`/o/${slugs.org}`);
		expect(data).toContain(fundingContact);
	});
});
