import { test, expect, deleteProjectsByPrefix } from './fixtures';

const TEST_EMAIL = process.env.TEST_EMAIL ?? 'admin@example.com';
const TEST_PASSWORD = process.env.TEST_PASSWORD ?? 'admin123';
const PREFIX = 'RefreshBtn ';

test.describe('Refresh button', () => {
  test.afterAll(async ({ request }) => {
    await deleteProjectsByPrefix(request, PREFIX);
  });

  test('reconnects and refetches while connected, without a connection banner', async ({ page, request }) => {
    await page.goto('/app/today');
    const button = page.getByRole('button', { name: 'Refresh (connected)' });
    await expect(button).toBeVisible();
    await expect(button).toHaveClass(/text-blue-600/);
    await page.waitForLoadState('networkidle');

    const login = await request.post('/api/auth/login', { data: { email: TEST_EMAIL, password: TEST_PASSWORD } });
    const headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
    const name = `${PREFIX}${Date.now()}`;
    expect((await request.post('/api/projects', { headers, data: { name } })).ok()).toBeTruthy();
    await expect(page.locator('aside').getByText(name)).toBeVisible();
    await page.waitForLoadState('networkidle');

    const newSocket = page.waitForEvent('websocket', ws => ws.url().includes('/hubs/sync'));
    const refetch = page.waitForResponse(r => r.url().endsWith('/api/projects') && r.ok());
    await button.click();
    await Promise.all([newSocket, refetch]);
    await expect(button).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByText(/^Reconnected$|reconnecting…/i)).toHaveCount(0);
  });

  test('turns red when the hub is unreachable and recovers on tap', async ({ page }) => {
    await page.goto('/app/today');
    await expect(page.getByRole('button', { name: 'Refresh (connected)' })).toBeVisible();

    await page.route('**/hubs/sync/**', route => route.abort());
    await page.getByRole('button', { name: 'Refresh (connected)' }).click();
    const lost = page.getByRole('button', { name: 'Refresh (connection lost)' });
    await expect(lost).toHaveClass(/text-red-600/);
    await expect(page.getByText('Could not connect to the server')).toBeVisible();
    await page.screenshot({ path: 'test-results/refresh-lost.png' });

    await page.unroute('**/hubs/sync/**');
    await lost.click();
    await expect(page.getByRole('button', { name: 'Refresh (connected)' })).toBeVisible();
  });

  test('is available in the mobile sidebar', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/app/today');
    await page.locator('main header button').click();
    await expect(page.getByRole('button', { name: 'Refresh (connected)' })).toBeInViewport();
    await page.waitForTimeout(300);
    await page.screenshot({ path: 'test-results/refresh-mobile.png' });
  });
});
