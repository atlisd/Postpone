import { test, expect } from './fixtures';

// Month names follow the account's locale, so months are picked by position and
// verified through the year in the title plus the picker's selected month.
test.describe('Calendar month picker', () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => localStorage.setItem('calendar-view', 'month'));
    await page.goto('/app/calendar');
  });

  test('jumps to a month in a typed year', async ({ page }) => {
    const title = page.locator('main h2').first();
    await title.getByRole('button').click();
    const picker = page.getByRole('dialog', { name: 'Go to month' });
    const months = picker.locator('.grid button');
    await expect(months).toHaveCount(12);

    await picker.getByLabel('Year', { exact: true }).fill('20');
    await expect(months.first()).toBeDisabled();

    await picker.getByLabel('Year', { exact: true }).fill('2041');
    const request = page.waitForRequest(r => r.url().includes('/api/calendar') && r.url().includes('2041-03'));
    await months.nth(2).click();
    await request;
    await expect(picker).toBeHidden();
    await expect(title).toContainText('2041');

    await title.getByRole('button').click();
    await expect(months.nth(2)).toHaveAttribute('aria-current', 'date');

    // Enter keeps the month and changes only the year
    await picker.getByLabel('Next year').click();
    await picker.getByLabel('Year', { exact: true }).press('Enter');
    await expect(title).toContainText('2042');
    await title.getByRole('button').click();
    await expect(months.nth(2)).toHaveAttribute('aria-current', 'date');

    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
  });

  test('fits on a phone and works in day view', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 740 });
    await page.evaluate(() => localStorage.setItem('calendar-view', 'day'));
    await page.reload();
    await page.locator('main h2').first().getByRole('button').click();
    const picker = page.getByRole('dialog', { name: 'Go to month' });
    const box = (await picker.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);

    await picker.getByLabel('Year', { exact: true }).fill('2035');
    const request = page.waitForRequest(r => r.url().includes('start=2035-06-01'));
    await picker.locator('.grid button').nth(5).click();
    await request;
  });
});
