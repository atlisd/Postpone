import { test, expect } from './fixtures';
import type { APIRequestContext } from '@playwright/test';

const TEST_EMAIL = process.env.TEST_EMAIL ?? 'admin@example.com';
const TEST_PASSWORD = process.env.TEST_PASSWORD ?? 'admin123';
const PREFIX = 'SetTag ';

async function authHeaders(request: APIRequestContext) {
  const res = await request.post('/api/auth/login', { data: { email: TEST_EMAIL, password: TEST_PASSWORD } });
  return { Authorization: `Bearer ${(await res.json()).accessToken}` };
}

async function deleteTagsByPrefix(request: APIRequestContext) {
  const headers = await authHeaders(request);
  const tags: Array<{ id: string; name: string }> = await (await request.get('/api/tags', { headers })).json();
  for (const t of tags.filter(t => t.name.startsWith(PREFIX))) {
    await request.delete(`/api/tags/${t.id}`, { headers });
  }
}

test.describe('Settings → Tags', () => {
  test.beforeEach(async ({ request }) => { await deleteTagsByPrefix(request); });
  test.afterAll(async ({ request }) => { await deleteTagsByPrefix(request); });

  test('lists unassigned tags and supports rename and delete', async ({ page, request }) => {
    const headers = await authHeaders(request);
    await request.post('/api/tags', { headers, data: { name: `${PREFIX}Alpha` } });
    await request.post('/api/tags', { headers, data: { name: `${PREFIX}Beta` } });

    await page.goto('/app/settings?tab=tags');
    const list = page.getByTestId('tags-settings-list');
    const alpha = list.getByTestId('tags-settings-row').filter({ hasText: `${PREFIX}Alpha` });
    const beta = list.getByTestId('tags-settings-row').filter({ hasText: `${PREFIX}Beta` });

    // Unassigned tags are listed here even though the sidebar hides them.
    await expect(alpha).toContainText('No open tasks');
    await expect(beta).toBeVisible();

    // Renaming to an existing name is rejected.
    await page.getByRole('button', { name: `Edit tag ${PREFIX}Alpha` }).click();
    await page.getByPlaceholder('Tag name').fill(`${PREFIX}Beta`);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(`A tag named "${PREFIX}Beta" already exists`)).toBeVisible();

    // Rename succeeds with a new name.
    await page.getByPlaceholder('Tag name').fill(`${PREFIX}Gamma`);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(list.getByText(`${PREFIX}Gamma`)).toBeVisible();
    await expect(alpha).toHaveCount(0);

    // Delete (accept the confirm dialog).
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: `Delete tag ${PREFIX}Beta` }).click();
    await expect(beta).toHaveCount(0);
  });
});
