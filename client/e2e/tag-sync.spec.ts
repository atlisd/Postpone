import { test, expect, deleteProjectsByPrefix } from './fixtures';
import type { APIRequestContext, Page } from '@playwright/test';

const TEST_EMAIL = process.env.TEST_EMAIL ?? 'admin@example.com';
const TEST_PASSWORD = process.env.TEST_PASSWORD ?? 'admin123';
const PREFIX = 'TagSync ';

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

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Opens a page and waits until the SignalR hub is connected and its connect-time refetch has
 * settled. Otherwise that refetch can land after the change under test and mask a missing
 * broadcast (the initial connect can take a few seconds).
 */
async function gotoWithLiveSync(page: Page, url: string) {
  const hubConnected = new Promise<void>(resolve => {
    page.on('websocket', ws => {
      if (!ws.url().includes('/hubs/sync')) return;
      // The SignalR handshake response is an empty JSON object.
      ws.on('framereceived', f => { if (String(f.payload).startsWith('{}')) resolve(); });
    });
  });
  await page.goto(url);
  await hubConnected;
  await page.waitForLoadState('networkidle');
}

/** Creates a project with one task due today carrying a fresh tag. */
async function seedTaggedTask(request: APIRequestContext) {
  const headers = await authHeaders(request);
  const ts = Date.now();
  const tagName = `${PREFIX}tag ${ts}`;
  const taskTitle = `${PREFIX}task ${ts}`;

  const project = await (await request.post('/api/projects', { headers, data: { name: `${PREFIX}${ts}` } })).json();
  const tag = await (await request.post('/api/tags', { headers, data: { name: tagName } })).json();
  const taskRes = await request.post(`/api/projects/${project.id}/tasks`, {
    headers,
    data: { title: taskTitle, dueDate: localToday(), tagIds: [tag.id] },
  });
  expect(taskRes.ok()).toBeTruthy();
  return { headers, tag, tagName, taskTitle };
}

test.describe('Tag changes sync to task lists', () => {
  test.beforeAll(async ({ request }) => {
    await deleteTagsByPrefix(request);
    await deleteProjectsByPrefix(request, PREFIX);
  });

  test.afterAll(async ({ request }) => {
    await deleteTagsByPrefix(request);
    await deleteProjectsByPrefix(request, PREFIX);
  });

  test('deleting a tag from the sidebar removes it from tasks in Today without a refresh', async ({ page, request }) => {
    const { tagName, taskTitle } = await seedTaggedTask(request);
    await gotoWithLiveSync(page, '/app/today');

    const main = page.locator('main');
    await expect(main.getByText(taskTitle)).toBeVisible();
    await expect(main.getByText(tagName)).toBeVisible();

    const sidebarTag = page.locator('aside .group\\/tag').filter({ hasText: tagName });
    await sidebarTag.scrollIntoViewIfNeeded();
    await sidebarTag.hover();
    await sidebarTag.locator('button').click();
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: 'Delete', exact: true }).click();

    await expect(page.locator('aside').getByText(tagName)).toHaveCount(0);
    await expect(main.getByText(taskTitle)).toBeVisible();
    await expect(main.getByText(tagName)).toHaveCount(0);
  });

  test('renaming a tag from another client updates the open task list', async ({ page, request }) => {
    const { headers, tag, tagName, taskTitle } = await seedTaggedTask(request);
    await gotoWithLiveSync(page, '/app/today');

    const main = page.locator('main');
    await expect(main.getByText(tagName)).toBeVisible();

    const renamed = `${tagName} renamed`;
    const res = await request.put(`/api/tags/${tag.id}`, { headers, data: { name: renamed } });
    expect(res.ok()).toBeTruthy();

    await expect(main.getByText(renamed)).toBeVisible();
    await expect(main.getByText(taskTitle)).toBeVisible();
  });
});
