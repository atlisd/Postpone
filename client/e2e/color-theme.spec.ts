import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';

const html = (page: Page) => page.locator('html');
const option = (page: Page, name: RegExp) => page.getByRole('radiogroup', { name: 'Color theme' }).getByRole('radio', { name });

async function pick(page: Page, name: RegExp) {
  if (await option(page, name).isChecked()) return; // choosing it again sends nothing
  const saved = page.waitForResponse(r => r.url().endsWith('/api/auth/me') && r.request().method() === 'PUT');
  // The radio itself is visually hidden; users click its card
  await option(page, name).locator('..').click();
  expect((await saved).ok()).toBeTruthy();
}

test.describe('Color theme', () => {
  let original: string | null = null;

  test.beforeEach(async ({ page }) => {
    await page.goto('/app/settings?tab=appearance');
    await expect(option(page, /^default/i)).toBeAttached();
    original = await html(page).getAttribute('data-color-theme');
  });

  test.afterEach(async ({ page }) => {
    await page.goto('/app/settings?tab=appearance');
    const card = page.locator(`input[name="color-theme"][value="${original ?? 'default'}"]`);
    if (!(await card.isChecked())) {
      const saved = page.waitForResponse(r => r.url().endsWith('/api/auth/me') && r.request().method() === 'PUT');
      await card.locator('..').click();
      await saved;
    }
  });

  test('is applied at once and follows the account to a device that has not seen it', async ({ page }) => {
    await pick(page, /^amber/i);
    await expect(html(page)).toHaveAttribute('data-color-theme', 'amber');
    await expect(option(page, /^amber/i)).toBeChecked();

    // Forget the local copy, so the value can only come from the profile
    await page.evaluate(() => localStorage.removeItem('tasker-color-theme'));
    await page.reload();
    await expect(html(page)).toHaveAttribute('data-color-theme', 'amber');
  });

  test('goes back to the previous theme when saving fails', async ({ page }) => {
    await pick(page, /^violet/i);
    await page.route('**/api/auth/me', route =>
      route.request().method() === 'PUT' ? route.fulfill({ status: 500, body: '' }) : route.continue());
    await option(page, /^forest/i).locator('..').click();
    await expect(page.getByText('Failed to save color theme')).toBeVisible();
    await expect(html(page)).toHaveAttribute('data-color-theme', 'violet');
    await page.unroute('**/api/auth/me');
  });

  test('previews show their own colors whatever theme the page uses', async ({ page }) => {
    const previewColors = () => page.locator('[data-color-theme] .bg-group-header').evaluateAll(els =>
      els.map(el => {
        const s = getComputedStyle(el);
        return [s.backgroundColor, s.color, s.borderBottomColor, getComputedStyle(el.parentElement!.parentElement!).backgroundColor].join('|');
      }));
    await page.getByRole('button', { name: 'Light', exact: true }).click();
    await pick(page, /^default/i);
    const before = await previewColors();
    expect(before).toHaveLength(20);

    await page.getByRole('button', { name: 'Dark', exact: true }).click();
    await pick(page, /^high contrast/i);
    await expect(html(page)).toHaveClass(/dark/);
    expect(await previewColors()).toEqual(before);
  });
});
