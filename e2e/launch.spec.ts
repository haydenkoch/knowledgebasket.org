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

type Page = Parameters<typeof test>[0]['page'];

async function signInWithForm(page: Page, email: string, password: string) {
	await page.goto('/auth/login?redirect=%2Faccount');
	await page.getByLabel('Email address').fill(email);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/account$/);
}

// Skips the form, which takes 8 sign-ins per 10 minutes: fewer than one full run needs.
async function signIn(page: Page, email: string, password: string) {
	const response = await page.request.post('/api/auth/sign-in/email', {
		headers: { origin: baseURL },
		data: { email, password }
	});
	expect(response.ok(), await response.text()).toBe(true);
	await page.goto('/account');
	await expect(page).toHaveURL(/\/account$/);
}

async function expectNoAxeViolations(
	page: Page,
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
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	try {
		for (const type of ['Art Exhibit', 'Performance', 'Beadwork']) {
			await sql`insert into events (slug, title, type, host_org, status, start_date)
				values (${randomUUID()}, ${type}, ${type}, ${host}, 'published', now() + interval '10 days')`;
		}
		await page.goto('/events?q=' + host + (isMobile ? '&type=Art%20Exhibit' : ''));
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

		// A shared link may write a space as %20 or name a page that is gone.
		await page.goto(`/events?q=${host}&type=Art%20Exhibit&page=9`);
		await expect(page).toHaveURL(/type=Art\+Exhibit$/);
		await expect(results.getByRole('listitem')).toHaveCount(1);
		if (!isMobile) {
			// The address keeps the view and follows a search that is cleared.
			await page.getByRole('tab', { name: 'Cards' }).locator('visible=true').click();
			const search = page
				.getByPlaceholder(/search/i)
				.locator('visible=true')
				.last();
			await search.fill('');
			await expect(page).toHaveURL(/\?view=cards&type=Art\+Exhibit$/);
		}
		expect(errors).toEqual([]);
	} finally {
		await sql`delete from events where host_org = ${host}`;
	}
});

test('homepage links to each coil and Enter submits the complete query', async ({
	page,
	isMobile
}) => {
	await page.goto('/');
	const coils = page.getByRole('navigation', { name: 'Browse all five coils' });
	await expect(coils.getByRole('link')).toHaveCount(5);
	for (const path of ['events', 'funding', 'red-pages', 'jobs', 'toolbox']) {
		await expect(coils.locator('a[href="/' + path + '"]')).toBeVisible();
	}
	await page.locator('.kb-dock').waitFor({ state: 'attached' });
	const search = page.getByRole('combobox', { name: 'Search Knowledge Basket' });
	await search.focus();
	const funding = page.getByRole('listbox').getByRole('button', { name: 'Funding', exact: true });
	const reset = page.getByRole('button', { name: 'Clear scope filter' });
	if (!isMobile) {
		await funding.hover();
		await expect(reset).toHaveCount(0);
	}
	await funding.click();
	await expect(reset).toBeInViewport();
	await reset.click();
	await expect(reset).toHaveCount(0);
	await search.fill('tribal');
	if (!isMobile) {
		await page.getByRole('button', { name: 'Search category, All results' }).click();
		await funding.click();
		await expect(search).toHaveValue('tribal');
		await reset.click();
	}
	await search.press('Enter');
	await expect(page).toHaveURL(/\/search\?.*q=tribal/);
	expect(new URL(page.url()).searchParams.get('coil')).toBeNull();
});

test('mobile browse filters open with a tap and close from the search row', async ({
	page,
	isMobile
}) => {
	test.skip(!isMobile, 'Mobile filter drawer');
	for (const path of ['events', 'funding', 'red-pages', 'jobs', 'toolbox']) {
		await page.goto('/' + path);
		const handle = page.getByRole('button', { name: 'Expand filter panel' });
		await expect(handle).toBeInViewport();
		await handle.tap();
		const done = page.getByRole('button', { name: 'Done', exact: true });
		await expect(done).toBeInViewport();
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
		).toBe(true);
		if (path === 'events') {
			const panel = page.locator('.mobile-peek-panel');
			const start = panel.getByLabel('Date range from');
			const original = await start.inputValue();
			await start.fill(await panel.getByLabel('Date range to').inputValue());
			await expect(panel.getByRole('status')).toContainText('1 active');
			await panel.getByRole('button', { name: 'Clear all filters' }).tap();
			await expect(start).toHaveValue(original);
		}
		if (path === 'toolbox') {
			await page.getByRole('button', { name: 'Any type', exact: true }).tap();
			await expect(page.locator('.kb-filter-popover-content')).toHaveCount(1);
			await page.keyboard.press('Escape');
			await expect(done).toBeInViewport();
		}
		await done.tap();
		const filters = page.getByRole('button', { name: 'Filters', exact: true });
		await expect(filters).toBeInViewport();
		await filters.tap();
		await expect(done).toBeInViewport();
		await page.keyboard.press('Escape');
		await expect(filters).toHaveAttribute('aria-expanded', 'false');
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

		await signInWithForm(page, user.email, user.password);
		await expect(page.getByRole('heading', { name: 'Playwright Admin' })).toBeVisible();
		await expect(page.getByRole('link', { name: 'Account settings' })).toBeVisible();
		await expectNoAxeViolations(page, 'account');

		await page.goto('/admin?tab=invalid');
		const queue = page.locator('#admin-main');
		await expect(queue.getByRole('heading', { name: 'Inbox' })).toBeVisible();
		await expectNoAxeViolations(page, 'admin', { include: ['#admin-main'] });
		await expect(queue.getByRole('link', { name })).toBeVisible();
		await expect(queue.getByText(/Deadline Jan 2, 2030/).first()).toBeVisible();
		expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);

		await queue.getByRole('button', { name: 'Filters' }).click();
		await page.getByRole('button', { name: /^Organization claims/ }).click();
		await expect(page).toHaveURL('/admin?tab=claims');
		await expect(queue.getByRole('link', { name })).toBeVisible();
		const [pending] =
			await sql`select count(*)::int as total from organization_claim_requests where status = 'pending'`;
		await expect(queue.getByRole('heading', { name: `Inbox ${pending.total}` })).toBeVisible();
		await expect(queue.getByText(/Deadline Jan 2, 2030/)).toHaveCount(0);
		await queue.getByRole('link', { name }).click();
		await expect(page).toHaveURL(`/admin/organizations/${org.id}#claim-${claim.id}`);
		await expect(page.getByRole('button', { name: 'Approve as owner' })).toBeVisible();

		await page.goto('/admin?tab=events');
		await page.getByRole('button', { name: new RegExp(title) }).click();
		const review = page.getByRole('form', { name: title });
		await expect(review.getByRole('link', { name: 'Preview listing' })).toHaveAttribute(
			'href',
			/^\/admin\/preview\/events\//
		);
		await review.getByRole('link', { name: 'Edit first' }).click();
		await expect(page.getByRole('textbox', { name: 'Event title' })).toHaveValue(title);
		await page.getByRole('button', { name: 'Back to Inbox', exact: true }).click();
		await expect(review).toBeVisible();
		await review.getByRole('button', { name: 'Publish' }).click();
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

test('event editors keep saved values, failed edits and pasted copy', async ({ page }) => {
	const admin = await createVerifiedCredentialUser();
	const title = 'Weaving circle ' + randomUUID();
	const pasted = 'Salmon festival ' + randomUUID();
	try {
		await signIn(page, admin.email, admin.password);
		await page.goto('/admin/events/new');
		await page.waitForLoadState('networkidle');
		await page.getByRole('textbox', { name: 'Event title' }).fill(title);
		await page.getByRole('button', { name: 'Save draft' }).click();
		await expect(page.getByRole('heading', { name: title })).toBeVisible();
		const details = page.getByRole('button', { name: 'Details', exact: true });
		if (await details.isVisible()) await details.click();
		const starts = page.getByRole('textbox', { name: 'Starts', exact: true });
		const location = page.locator('input[name=location]');
		await location.fill('River park');
		await page.getByRole('button', { name: 'Publish', exact: true }).click();
		await expect(page.getByText('Add a valid event start date.')).toBeVisible();
		await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
		await expect(location).toHaveValue('River park');
		await expect(starts).toBeFocused();
		await starts.fill('Feb 6, 2030');
		await page.getByRole('textbox', { name: 'Starts time' }).fill('10am');
		await page.getByRole('button', { name: 'Publish', exact: true }).click();
		await expect(page.getByRole('button', { name: 'Update live listing' })).toBeVisible();
		await expect(page.locator('[name=title]')).toHaveValue(title);
		await expect(page.locator('input[name=startDate]')).toHaveValue('2030-02-06T10:00');
		await expect(page.getByText('All changes are live', { exact: true })).toBeVisible();
		await location.fill('My unsaved changes');
		await sql`update events set location='A newer edit', updated_at=now() where title=${title}`;
		await page.getByRole('button', { name: 'Update live listing' }).click();
		await expect(page.getByRole('link', { name: 'Open the saved version' })).toHaveAttribute(
			'target',
			'_blank'
		);
		await expect(location).toHaveValue('My unsaved changes');
		await expect(page.getByText('Changes not live yet', { exact: true })).toBeVisible();
		expect(await sql`select location from events where title=${title}`).toMatchObject([
			{ location: 'A newer edit' }
		]);

		// A second event, copied from an email. One sign-in serves both, because sign-ins are limited.
		await page.goto('/admin/events/new');
		await page.waitForLoadState('networkidle');
		await page.getByRole('textbox', { name: 'Event title' }).fill(pasted);
		const copy = page.getByRole('textbox', { name: 'description', exact: true });
		await copy.click();
		await copy.evaluate((element) => {
			const data = new DataTransfer();
			data.setData(
				'text/html',
				'<style>p{color:red}</style><h1 style="color:red">Schedule</h1><p class="MsoNormal">Come <span style="font-weight:700">early</span></p><ul><li>Food</li></ul><p><a href="https://example.org/map">Map</a> <a href="javascript:alert(1)">Bad</a></p><img src="https://example.org/track.gif"><script>alert(1)</script>'
			);
			element.dispatchEvent(
				new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
			);
		});
		await expect(copy.getByRole('heading', { name: 'Schedule' })).toBeVisible();
		await expect(copy.getByRole('listitem')).toHaveText('Food');
		await expect(copy.getByRole('link')).toHaveCount(1);
		await expect(copy.locator('img, script, style')).toHaveCount(0);
		await expect(copy).not.toContainText('alert');
		if (await details.isVisible()) await details.click();
		await page.getByRole('textbox', { name: 'Starts', exact: true }).fill('Wed, Feb 6, 2030');
		await page.getByRole('textbox', { name: 'Starts time' }).fill('noon');
		await page.getByRole('textbox', { name: 'Ends time' }).fill('9 pm');
		await page.getByText('Visibility and notes').click();
		await page.getByRole('switch', { name: 'Featured' }).click();
		await page.getByRole('button', { name: 'Save draft' }).click();
		await expect(page.getByText('Saved, not public yet')).toBeVisible();
		await expect(page.locator('input[name=endDate]')).toHaveValue('2030-02-06T21:00');
		const [saved] = await sql`select featured, description from events where title=${pasted}`;
		expect(saved.featured).toBe(true);
		expect(saved.description).toContain('<strong>early</strong>');
		expect(saved.description).not.toMatch(/style=|class=|javascript:/);
	} finally {
		await sql`delete from events where title in (${title}, ${pasted})`;
		await admin.cleanup();
	}
});

test('staff can filter listings and save formatted event copy without an editor license', async ({
	page
}) => {
	const admin = await createVerifiedCredentialUser();
	const title = 'Sierra gathering ' + randomUUID();
	try {
		await signIn(page, admin.email, admin.password);
		await page.goto('/admin/events');
		await page.waitForLoadState('networkidle');
		await page.getByRole('button', { name: 'Filters and sort' }).click();
		await page.getByRole('button', { name: /In review/ }).click();
		await expect(page).toHaveURL(/status=pending/);
		await page.getByRole('link', { name: 'Add event' }).click();
		await page.getByRole('button', { name: 'Back to Events' }).click();
		await expect(page).toHaveURL(/status=pending/);
		await page.getByRole('link', { name: 'Remove status filter' }).click();
		await expect(page).toHaveURL('/admin/events');
		for (const [label, file] of [
			['Export CSV', 'events.csv'],
			['Export iCal', 'events.ics']
		]) {
			await page.getByRole('button', { name: 'More events tools' }).press('Enter');
			const saved = page.waitForEvent('download');
			await page.getByRole('menuitem', { name: label }).press('Enter');
			expect((await saved).suggestedFilename()).toBe(file);
		}
		await page.keyboard.press('ControlOrMeta+k');
		await page.getByPlaceholder('Find a listing or page…').fill('Add event');
		await page.keyboard.press('Enter');
		await page.getByRole('textbox', { name: 'Event title' }).fill(title);
		const details = page.getByRole('button', { name: 'Details', exact: true });
		const write = page.getByRole('button', { name: 'Write', exact: true });
		await expect(page.getByRole('textbox', { name: 'description', exact: true })).toBeVisible();
		if (await details.isVisible()) await details.click();
		await page.getByText('Hybrid', { exact: true }).click();
		if (await write.isVisible()) await write.click();
		const copy = page.getByRole('textbox', { name: 'description', exact: true });
		const focus = page.getByRole('button', { name: 'Focus', exact: true });
		if (await focus.isVisible()) {
			await focus.click();
			await expect(page.locator('#editor-details')).toBeHidden();
			await expect(page.getByRole('navigation', { name: 'Admin', exact: true })).toBeHidden();
			await page.keyboard.press('Escape');
			await expect(page.locator('#editor-details')).toBeVisible();
		}
		await copy.click();
		await copy.pressSequentially('## Plan');
		await expect(copy.locator('h2')).toHaveText('Plan');
		await copy.press('Enter');
		await copy.pressSequentially('- Lunch');
		await expect(copy.locator('ul li')).toHaveText('Lunch');
		await copy.press('ControlOrMeta+k');
		await expect(page.getByRole('textbox', { name: 'Link address' })).toBeFocused();
		await page.keyboard.press('Escape');
		await copy.press('Enter');
		await copy.press('Enter');
		await copy.pressSequentially('Gather at the river');
		await copy.press('Shift+Home');
		await copy.press('ControlOrMeta+b');
		if (await focus.isVisible())
			await expect(page.getByRole('navigation', { name: 'Admin', exact: true })).toBeInViewport();
		await page.getByRole('button', { name: 'Italic', exact: true }).click();
		await expect(copy.locator('b,strong')).toHaveText('Gather at the river');
		await page.getByRole('button', { name: 'Save draft' }).click();
		await expect(page.getByRole('heading', { name: title })).toBeVisible();
		await page.reload();
		await expect(copy.locator('h2')).toHaveText('Plan');
		await expect(copy.locator('ul li')).toHaveText('Lunch');
		await expect(copy.locator('b,strong')).toHaveText('Gather at the river');
		if (await details.isVisible()) await details.click();
		await expect(page.getByRole('radio', { name: 'Hybrid' })).toBeChecked();
	} finally {
		await sql`delete from events where title=${title}`;
		await admin.cleanup();
	}
});

test('narrow screens keep listing rows aligned and long titles whole', async ({ page }) => {
	const admin = await createVerifiedCredentialUser();
	const slug = randomUUID();
	const title = 'Eastern Sierra community workshops and storytelling weekend';
	try {
		await sql`insert into events(title,slug,status,contact_email,location,start_date) values (${title},${slug},'published','contact@example.org','Bishop',now())`;
		await page.setViewportSize({ width: 360, height: 760 });
		await signIn(page, admin.email, admin.password);
		await page.goto('/admin/events?search=' + encodeURIComponent(title));
		await page.waitForLoadState('networkidle');
		const row = page.getByRole('row').filter({ hasText: title }).first();
		const titleBox = await row.getByRole('link', { name: title, exact: true }).boundingBox();
		const statusBox = await row.locator('[data-status]').boundingBox();
		expect(titleBox?.x).toBeCloseTo(statusBox!.x, 0);
		await expect(row.locator('td:last-child').getByRole('button')).toBeInViewport({ ratio: 1 });
		expect(
			await row.evaluate((element) => {
				const box = element.getBoundingClientRect();
				return (
					box.right <= window.innerWidth &&
					[...element.querySelectorAll('a,button')].every((a) => {
						const r = a.getBoundingClientRect();
						return r.top >= box.top && r.bottom <= box.bottom && r.right <= box.right;
					})
				);
			})
		).toBe(true);
		await row.getByRole('button', { name: 'More actions for ' + title }).press('Enter');
		await expect(page.getByRole('menuitem', { name: 'View on site' })).toHaveAttribute(
			'href',
			'/events/' + slug
		);
		await expect(page.getByRole('menuitem', { name: 'Email contact' })).toBeVisible();
		await page.keyboard.press('Escape');
		await row.getByRole('checkbox').press('Space');
		await expect(
			page.getByLabel(/^Selected /).getByText('1 selected', { exact: true })
		).toBeVisible();

		// Older Safari has no `field-sizing`; the editor's title still shows every line there.
		await page.addInitScript(() => {
			CSS.supports = () => false;
			addEventListener('DOMContentLoaded', () => {
				const style = document.createElement('style');
				style.textContent = 'textarea { field-sizing: fixed !important; }';
				document.head.append(style);
			});
		});
		await page.goto('/admin/events/new');
		const box = page.getByRole('textbox', { name: 'Event title' });
		const height = () => box.evaluate((element) => element.clientHeight);
		await box.fill('Short');
		const oneLine = await height();
		await box.fill(title);
		await expect.poll(height).toBeGreaterThan(oneLine);
		expect(await height()).toBe(await box.evaluate((element) => element.scrollHeight));
	} finally {
		await sql`delete from events where slug=${slug}`;
		await admin.cleanup();
	}
});

test('staff can reorder, trim and delete a curated list without losing an event', async ({
	page
}) => {
	const admin = await createVerifiedCredentialUser();
	const list = randomUUID();
	const first = randomUUID();
	const second = randomUUID();
	try {
		// Only the list the Events page features has an order to change.
		await sql`update event_lists set slug=${'aside-' + list} where slug='featured'`;
		await sql`insert into event_lists(id,slug,title) values (${list},'featured','Summer gatherings')`;
		await sql`insert into events(id,slug,title,status,start_date) values
 (${first},${first},'Morning walk','published',now()),
 (${second},${second},'Story circle','published',now())`;
		await sql`insert into event_list_items(list_id,event_id,sort_order) values (${list},${first},0),(${list},${second},1)`;
		await signIn(page, admin.email, admin.password);
		await page.goto('/admin/events/lists/' + list, { waitUntil: 'networkidle' });
		const up = page.getByRole('button', { name: 'Move Story circle up' });
		const save = page.getByRole('button', { name: 'Save order' });
		await expect(save).toBeHidden();
		await up.press('Enter');
		await save.press('Enter');
		await expect(page.getByText('Order saved', { exact: true })).toBeVisible();
		await expect(save).toBeHidden();
		await page.reload({ waitUntil: 'networkidle' });
		await expect(up).toBeDisabled();
		const remove = page.getByRole('button', { name: /^Remove (Morning walk|Story circle)$/ });
		await expect(remove.first()).toBeInViewport();
		await remove.first().press('Enter');
		const prompt = page.getByRole('heading', { name: 'Remove “Story circle” from this list?' });
		await expect(prompt).toBeVisible();
		await page.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
		await expect(prompt).toBeHidden();
		await expect(remove).toHaveCount(2);

		await remove.first().press('Enter');
		await page.getByRole('button', { name: 'Remove', exact: true }).press('Enter');
		await expect(remove).toHaveCount(1);
		await expect(page.getByRole('link', { name: 'Morning walk' })).toBeFocused();

		await page.getByRole('button', { name: 'More actions' }).press('Enter');
		await page.getByRole('menuitem', { name: 'Delete list…' }).press('Enter');
		await expect(page.getByText('Its events stay in Events.')).toBeVisible();
		await page.getByRole('button', { name: 'Delete list', exact: true }).press('Enter');
		await page.waitForURL('**/admin/events?tab=lists');
		await expect(page.getByText('“Summer gatherings” deleted')).toBeVisible();
		expect(await sql`select id from event_lists where id=${list}`).toHaveLength(0);
		expect(await sql`select id from events where id in (${first},${second})`).toHaveLength(2);
	} finally {
		await sql`delete from event_lists where id=${list}`;
		await sql`update event_lists set slug='featured' where slug=${'aside-' + list}`;
		await sql`delete from events where id in (${first},${second})`;
		await admin.cleanup();
	}
});
