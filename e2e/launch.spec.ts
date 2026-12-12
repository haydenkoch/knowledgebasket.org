import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import postgres from 'postgres';
import { CONSENT_VERSION } from '../src/lib/legal/config';

const sql = postgres(process.env.DATABASE_URL ?? 'postgres://kb:kbdev@localhost:5432/kb');
const baseURL = `http://127.0.0.1:${process.env.PLAYWRIGHT_PORT ?? '4273'}`;
const seededConsent = JSON.stringify({
	version: CONSENT_VERSION,
	updatedAt: new Date('2026-04-06T00:00:00.000Z').toISOString(),
	source: 'preferences',
	globalPrivacyControl: false,
	categories: {
		essential: true,
		preferences: true,
		analytics: false,
		marketing: false
	}
});

async function createVerifiedCredentialUser(role: 'contributor' | 'admin' = 'admin') {
	const { hashPassword } = await import('../node_modules/better-auth/dist/crypto/password.mjs');
	const userId = randomUUID();
	const accountId = randomUUID();
	const email = `playwright-${Date.now()}-${randomUUID()}@example.com`;
	const password = 'playwright-pass-123';
	const passwordHash = await hashPassword(password);

	await sql`insert into "user" (id, name, email, email_verified, role, created_at, updated_at)
		values (${userId}, 'Playwright Admin', ${email}, true, ${role}, now(), now())`;
	await sql`insert into account (id, account_id, provider_id, user_id, password, created_at, updated_at)
		values (${accountId}, ${userId}, 'credential', ${userId}, ${passwordHash}, now(), now())`;

	return {
		email,
		password,
		cleanup: async () => {
			await sql`delete from account where id = ${accountId}`;
			await sql`delete from "user" where id = ${userId}`;
		}
	};
}

async function signIn(page: Parameters<typeof test>[0]['page'], email: string, password: string) {
	await page.goto('/auth/login?redirect=%2Faccount');
	await page.getByLabel('Email address').fill(email);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/account$/);
}

async function expectNoAxeViolations(
	page: Parameters<typeof test>[0]['page'],
	label: string,
	options?: { exclude?: string[]; include?: string[] }
) {
	let builder = new AxeBuilder({ page });
	for (const selector of options?.include ?? []) {
		builder = builder.include(selector);
	}
	for (const selector of options?.exclude ?? []) {
		builder = builder.exclude(selector);
	}
	const results = await builder.analyze();
	expect(results.violations, `${label} axe violations`).toEqual([]);
}

test.beforeEach(async ({ context }) => {
	await context.addInitScript((consentValue: string) => {
		window.localStorage.setItem('kb:consent', consentValue);
	}, seededConsent);
	await context.addCookies([
		{
			name: 'kb_consent',
			value: encodeURIComponent(seededConsent),
			url: baseURL
		}
	]);
});

test.afterAll(async () => {
	await sql.end({ timeout: 5 });
});

test('public browse routes render their primary titles', async ({ context }) => {
	const routes = [
		['/', /Knowledge Basket/],
		['/events', /Events \| Knowledge Basket/],
		['/funding', /Funding \| Knowledge Basket/],
		['/red-pages', /Red Pages \| Knowledge Basket/],
		['/jobs', /Job Board \| Knowledge Basket/],
		['/toolbox', /Toolbox \| Knowledge Basket/],
		['/search?q=tribal', /Search results for "tribal"/]
	] as const;

	for (const [route, titlePattern] of routes) {
		const routePage = await context.newPage();
		try {
			await routePage.goto(route, { waitUntil: 'domcontentloaded' });
			await expect(routePage).toHaveTitle(titlePattern);
		} finally {
			await routePage.close();
		}
	}
});

test('Toolbox keeps its results and filters across pages and clears a search', async ({ page }) => {
	await page.goto('/toolbox?scope=jobs&limit=6');
	const results = page.getByRole('region', { name: 'Toolbox results' });
	await expect(results.locator('a[href^="/toolbox/"]')).toHaveCount(6);
	await results.getByRole('link', { name: 'Go to next page' }).click();
	await expect(page).toHaveURL(/page=2/);
	await expect(results.getByRole('link', { name: 'Go to page 2' })).toHaveAttribute(
		'aria-current',
		'page'
	);

	const query = page.getByPlaceholder('Search toolbox…').filter({ visible: true }).first();
	await query.fill('no-such-toolkit-xyz');
	await expect(results.getByText(/No .*found/i)).toBeVisible();
	expect(new URL(page.url()).searchParams.has('page')).toBe(false);
	await results.getByRole('button', { name: 'Clear all filters' }).click();
	await expect(query).toHaveValue('');
	await expect(results.locator('a[href^="/toolbox/"]')).toHaveCount(6);
});

test('events filter by host and keep the exact event type on reload', async ({
	page,
	isMobile
}) => {
	const host = randomUUID();
	try {
		for (const type of ['Art Exhibit', 'Performance', 'Beadwork']) {
			await sql`insert into events (slug, title, type, host_org, status, start_date)
				values (${randomUUID()}, ${type}, ${type}, ${host}, 'published', now() + interval '10 days')`;
		}
		await page.goto('/events?q=' + host + (isMobile ? '&type=Art+Exhibit' : ''));
		const results = page.getByRole('region', { name: 'Event results' });
		if (!isMobile) {
			await expect(results.getByRole('listitem')).toHaveCount(3);
			await page.getByRole('button', { name: 'Add event types' }).click();
			await expect(page.getByRole('option', { name: 'Beadwork', exact: true })).toBeVisible();
			await page.getByRole('option', { name: 'Art Exhibit', exact: true }).click();
			await page.keyboard.press('Escape');
			await expect(page).toHaveURL(/type=Art\+Exhibit/);
		}
		await page.reload();
		await expect(results.getByRole('listitem')).toHaveCount(1);
		await expect(results.getByRole('heading', { name: 'Art Exhibit' })).toBeVisible();
	} finally {
		await sql`delete from events where host_org = ${host}`;
	}
});

test('signed-out users are redirected away from protected account and admin routes', async ({
	page
}) => {
	await page.goto('/account/privacy');
	await expect(page).toHaveURL(/\/auth\/login\?redirect=%2Faccount%2Fprivacy/);
	await expect(page.getByLabel('Email address')).toBeVisible();

	await page.goto('/admin');
	await expect(page).toHaveURL(/\/auth\/login\?redirect=%2Fadmin/);
	await expect(page.getByLabel('Email address')).toBeVisible();
});

test('staff can sign in, open a claim, and publish an event in progress', async ({ page }) => {
	const user = await createVerifiedCredentialUser();
	const slug = randomUUID();
	const name = `Arts council ${slug}`;
	const title = `Gathering ${slug}`;
	try {
		const [org] =
			await sql`insert into organizations (slug, name) values (${slug}, ${name}) returning id`;
		const [claim] =
			await sql`insert into organization_claim_requests (organization_id, requester_user_id, requested_email)
			select ${org.id}, id, email from "user" where email = ${user.email} returning id`;
		await sql`insert into jobs (slug, title, status, application_deadline)
			values (${slug}, ${'Coordinator'.repeat(12)}, 'pending', '2030-01-02 00:00:00+00')`;

		await sql`insert into events (slug, title, status, start_date, end_date)
			values (${slug}, ${title}, 'pending', now() - interval '2 days', now() + interval '1 day')`;

		await signIn(page, user.email, user.password);
		await expect(page.getByRole('heading', { name: 'Playwright Admin' })).toBeVisible();
		await expect(page.getByRole('link', { name: 'Account settings' })).toBeVisible();
		await expectNoAxeViolations(page, 'account');

		await page.goto('/admin?tab=invalid');
		const queue = page.locator('#admin-main');
		await expect(queue.getByRole('heading', { name: 'Work queue' })).toBeVisible();
		await expectNoAxeViolations(page, 'admin', { include: ['#admin-main'] });
		await expect(queue.getByRole('link', { name })).toBeVisible();
		await expect(queue.getByText(/Deadline Jan 2, 2030/).first()).toBeVisible();
		expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);

		await queue.getByRole('link', { name: 'Claims', exact: true }).click();
		await expect(queue.getByRole('link', { name })).toBeVisible();
		const [pending] =
			await sql`select count(*)::int as total from organization_claim_requests where status = 'pending'`;
		await expect(queue.getByRole('status')).toHaveText(`Needs attention ${pending.total}`);
		await expect(queue.getByText(/Deadline Jan 2, 2030/)).toHaveCount(0);
		await queue.getByRole('link', { name }).click();
		await expect(page).toHaveURL(`/admin/organizations/${org.id}#claim-${claim.id}`);
		await expect(page.getByRole('button', { name: 'Approve as owner' })).toBeVisible();

		await page.goto('/admin?tab=events');
		const review = page.getByRole('form', { name: title });
		await review.getByRole('button', { name: 'Approve' }).click();
		await expect(review).toHaveCount(0);
		const [event] = await sql`select status from events where slug = ${slug}`;
		expect(event.status).toBe('published');
		await page.goto(`/events?q=${slug}`);
		await expect(page.getByRole('heading', { name: title, exact: true }).first()).toBeVisible();
		await page.goto(`/events?future=1&view=cards&q=${slug}`);
		await expect(page.getByRole('heading', { name: title, exact: true }).first()).toBeVisible();
		await page.waitForLoadState('networkidle');
		await page.getByRole('tab', { name: 'Calendar', exact: true }).first().click();
		await expect(page.locator('.kb-calendar-view .sx__calendar')).toBeVisible();
		await page.getByRole('tab', { name: 'List', exact: true }).first().click();
		await expect(page.getByRole('heading', { name: title, exact: true }).first()).toBeVisible();
	} finally {
		await sql`delete from jobs where slug = ${slug}`;
		await sql`delete from organizations where slug = ${slug}`;
		await sql`delete from events where slug = ${slug}`;
		await user.cleanup();
	}
});

test('admin quick find searches admin scopes only for privileged users', async ({ page }) => {
	const searchUrl = '/api/search?q=kb&surface=admin&scope=sources';
	const contributor = await createVerifiedCredentialUser('contributor');
	const admin = await createVerifiedCredentialUser('admin');

	try {
		await signIn(page, contributor.email, contributor.password);
		const contributorSearch = await page.request.get(searchUrl);
		const contributorPayload = await contributorSearch.json();
		expect(contributorPayload.request).toMatchObject({ surface: 'autocomplete', scope: 'all' });

		await page.context().clearCookies();
		await signIn(page, admin.email, admin.password);
		const adminSearch = await page.request.get(searchUrl);
		expect(adminSearch.headers()['cache-control']).toContain('no-store');
		const adminPayload = await adminSearch.json();
		expect(adminPayload.request).toMatchObject({ surface: 'admin', scope: 'sources' });
	} finally {
		await contributor.cleanup();
		await admin.cleanup();
	}
});

test('representative public pages and sign-in pass axe', async ({ page }) => {
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Search the Knowledge Basket' })).toBeVisible();
	await expectNoAxeViolations(page, 'home');

	await page.goto('/events');
	await expect(page).toHaveTitle(/Events \| Knowledge Basket/);
	await expectNoAxeViolations(page, 'events', {
		exclude: ['.kb-submit-tab', '.kb-submit-bar']
	});

	await page.goto('/auth/login');
	await expect(page.getByLabel('Email address')).toBeVisible();
	await expectNoAxeViolations(page, 'auth login');
});

test('the ten create forms post to their own page and Toolbox delivers a receipt', async ({
	page
}) => {
	test.setTimeout(120_000);
	const title = 'Community resource ' + randomUUID();
	const admin = await createVerifiedCredentialUser();
	try {
		const sections = ['events', 'funding', 'jobs', 'red-pages', 'toolbox'];
		for (const staff of [false, true]) {
			if (staff) await signIn(page, admin.email, admin.password);
			for (const section of sections) {
				const path = staff ? '/admin/' + section + '/new' : '/' + section + '/submit';
				await page.goto(path);
				const form = page
					.locator('form[method="POST" i]')
					.filter({ has: page.locator('[name="description"]') });
				expect(await form.evaluate((el) => (el as HTMLFormElement).action)).toBe(
					new URL(path, page.url()).href
				);
				if (staff || section !== 'toolbox') continue;
				for (const [name, value] of Object.entries({
					resource_title: title,
					url: 'https://example.org/community',
					description: 'Guide to the community archive.',
					contact_name: 'Local contributor',
					email: 'editor@example.org'
				})) {
					await form.locator('[name="' + name + '"]').fill(value);
				}
				await form.getByRole('button', { name: 'Submit for review' }).click();
				await expect(page.getByText('Resource submitted', { exact: true })).toBeVisible();
				expect(await sql`select status from toolbox_resources where title=${title}`).toMatchObject([
					{ status: 'pending' }
				]);
			}
		}
	} finally {
		await sql`delete from toolbox_resources where title=${title}`;
		await admin.cleanup();
	}
});

test('mobile filters open by tap, scroll with the keyboard and close on Escape', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 750 });
	await page.goto('/events');
	const handle = page.getByRole('button', { name: 'Expand filter panel' });
	await expect(handle).toBeInViewport();
	if (test.info().project.use.hasTouch) await handle.tap();
	else await handle.click();
	const close = page.getByRole('button', { name: 'Collapse filter panel' });
	await expect(close).toHaveAttribute('aria-expanded', 'true');
	await close.focus();
	await page.keyboard.press('Tab');
	const filters = page.getByRole('region', { name: 'Listing filters' });
	await expect(filters).toBeFocused();
	await page.keyboard.press('PageDown');
	await expect.poll(() => filters.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	await page.keyboard.press('Escape');
	await expect(handle).toBeFocused();
	await expect(handle).toHaveAttribute('aria-expanded', 'false');
	await page.keyboard.press('Enter');
	await expect(close).toBeVisible();
	await close.click();
	await expect(handle).toBeVisible();
});
