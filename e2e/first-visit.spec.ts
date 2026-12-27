import { test, expect } from '@playwright/test';

test('a first-time visitor can filter events before choosing cookies', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 750 });
	await page.goto('/events');
	const notice = page.getByRole('button', { name: 'Customize', exact: true });
	await expect(notice).toBeVisible();
	const open = page.getByRole('button', { name: 'Expand filter panel' });
	const close = page.getByRole('button', { name: 'Collapse filter panel' });
	await open.click();
	await close.click();
	await expect(notice).toBeVisible();
	await page.getByRole('button', { name: 'Essential only' }).click();
	await expect(notice).toBeHidden();
	await page.reload();
	await expect(open).toBeEnabled();
	await expect(notice).toBeHidden();
});
