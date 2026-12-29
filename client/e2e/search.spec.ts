import { test, expect, deleteProjectsByPrefix } from './fixtures';
import type { APIRequestContext, Page } from '@playwright/test';

// Search finds tasks across projects and lets you edit them in place.

const PREFIX = 'Search ';
const TS = Date.now();
const PROJECT_A = `${PREFIX}A ${TS}`;
const PROJECT_B = `${PREFIX}B ${TS}`;
const TITLE = `Þvottavél 100% ${TS}`;
const DESCRIBED = `Described ${TS}`;
const SUBTASKED = `Subtasked ${TS}`;
const DONE = `Done ${TS}`;
const DAILY = `Daily ${TS}`;
const TAGGED = `Tagged ${TS}`;
const TAG = `searchtag${TS}`;
const MOVED = `Movable ${TS}`;
const CHORE = `Chore ${TS}`;
const OUTSIDER_EMAIL = 'search-outsider@example.com';
const OUTSIDER_PASSWORD = 'SearchOutsider123!';

function dateStr(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function authHeaders(request: APIRequestContext, email = process.env.TEST_EMAIL, password = process.env.TEST_PASSWORD) {
  const login = await request.post('/api/auth/login', { data: { email, password } });
  expect(login.ok()).toBeTruthy();
  return { Authorization: `Bearer ${(await login.json()).accessToken}` };
}

/** Projects are removed by prefix; tags and the second user outlive them. */
async function cleanUp(request: APIRequestContext) {
  await deleteProjectsByPrefix(request, PREFIX);
  const headers = await authHeaders(request);
  const tags: { id: string; name: string }[] = await (await request.get('/api/tags', { headers })).json();
  for (const t of tags.filter(t => t.name.startsWith('searchtag'))) {
    await request.delete(`/api/tags/${t.id}`, { headers });
  }
  const users: { id: string; email: string }[] = await (await request.get('/api/admin/users', { headers })).json();
  for (const u of users.filter(u => u.email === OUTSIDER_EMAIL)) {
    await request.delete(`/api/admin/users/${u.id}`, { headers });
  }
}

async function seed(request: APIRequestContext) {
  const headers = await authHeaders(request);
  const post = async (url: string, data: object = {}) => {
    const res = await request.post(url, { headers, data });
    expect(res.ok()).toBeTruthy();
    return res.json();
  };
  const a = await post('/api/projects', { name: PROJECT_A });
  const b = await post('/api/projects', { name: PROJECT_B });
  await post(`/api/projects/${a.id}/tasks`, { title: TITLE });
  await post(`/api/projects/${b.id}/tasks`, { title: DESCRIBED, description: `needle${TS} in the details` });
  const sub = await post(`/api/projects/${b.id}/tasks`, { title: SUBTASKED });
  await post(`/api/tasks/${sub.id}/subtasks`, { title: `needle${TS} step` });
  const done = await post(`/api/projects/${a.id}/tasks`, { title: DONE });
  await post(`/api/tasks/${done.id}/complete`);
  const daily = await post(`/api/projects/${a.id}/tasks`, { title: DAILY, dueDate: dateStr(0) });
  const recurrence = await request.put(`/api/tasks/${daily.id}/recurrence`, { headers, data: { rrule: 'FREQ=DAILY' } });
  expect(recurrence.ok()).toBeTruthy();
  const chore = await post(`/api/projects/${a.id}/tasks`, { title: CHORE, dueDate: dateStr(0) });
  const weekly = await request.put(`/api/tasks/${chore.id}/recurrence`, { headers, data: { rrule: 'FREQ=WEEKLY' } });
  expect(weekly.ok()).toBeTruthy();
  const tag = await post('/api/tags', { name: TAG });
  await post(`/api/projects/${a.id}/tasks`, { title: TAGGED, tagIds: [tag.id] });
  await post(`/api/projects/${a.id}/tasks`, { title: MOVED });
  // One occurrence with its own title
  const edited = await request.put(`/api/tasks/${daily.id}/occurrences/${dateStr(3)}`, {
    headers, data: { title: `Special${TS}` },
  });
  expect(edited.ok()).toBeTruthy();
}

const rows = (page: Page) => page.locator('[data-task-drag-id]');
const row = (page: Page, title: string) => rows(page).filter({ hasText: title });
const box = (page: Page) => page.getByLabel('Search tasks');
const titleInput = (page: Page) => page.getByPlaceholder('Task title');

test.describe('Search', () => {
  test.beforeAll(async ({ request }) => {
    await cleanUp(request);
    await seed(request);
  });
  test.afterAll(async ({ request }) => {
    await cleanUp(request);
  });

  test('opens from the icon bar and matches titles, descriptions and subtasks', async ({ page }) => {
    await page.goto('/app/tomorrow');
    const iconBar = page.locator('aside').first();
    await iconBar.getByTitle('Search').click();
    await expect(page).toHaveURL(/\/app\/search$/);
    await expect(box(page)).toBeFocused();

    // Case-insensitive, any word order, and % is not a wildcard
    await page.keyboard.type(`${TS} ÞVOTTA 0%`);
    await expect(rows(page)).toHaveCount(1);
    await expect(row(page, TITLE)).toContainText(PROJECT_A);
    await box(page).fill(`${TS} 1%0`);
    await expect(page.getByText('No matching tasks')).toBeVisible();

    await box(page).fill(`needle${TS}`);
    await expect(rows(page)).toHaveCount(2);
    await expect(row(page, DESCRIBED)).toHaveCount(1);
    await expect(row(page, SUBTASKED)).toHaveCount(1);

    await page.reload();
    await expect(box(page)).toHaveValue(`needle${TS}`);
    await expect(rows(page)).toHaveCount(2);

    await iconBar.getByTitle('Tasks').click();
    await expect(page).toHaveURL(/\/app\/tomorrow/);
  });

  test('a task stays open while edited, even when it stops matching', async ({ page }) => {
    await page.goto(`/app/search?q=${encodeURIComponent(DESCRIBED)}`);
    await row(page, DESCRIBED).click();
    const refetched = page.waitForResponse(r => r.url().includes('keepTaskId'));
    await titleInput(page).fill(`Renamed ${TS}`);
    await titleInput(page).blur();
    await refetched;
    await expect(row(page, `Renamed ${TS}`)).toHaveCount(1);
    await expect(titleInput(page)).toHaveValue(`Renamed ${TS}`);

    await page.reload();
    await expect(page.getByText('No matching tasks')).toBeVisible();
    await box(page).fill(`Renamed ${TS}`);
    await expect(rows(page)).toHaveCount(1);
  });

  test('completed tasks are only shown on request', async ({ page }) => {
    await page.goto(`/app/search?q=${encodeURIComponent(DONE)}`);
    await expect(page.getByText('No matching tasks')).toBeVisible();
    await page.getByRole('button', { name: 'Show completed' }).click();
    await expect(row(page, DONE)).toHaveCount(1);

    await box(page).fill(SUBTASKED);
    await expect(row(page, SUBTASKED)).toHaveCount(1);
    await page.getByRole('button', { name: 'Hide completed' }).click();
    await row(page, SUBTASKED).locator('button').first().click();
    await expect(page.getByText('No matching tasks')).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(row(page, SUBTASKED)).toHaveCount(1);
  });

  test('a recurring series shows once, at its matching occurrence', async ({ page }) => {
    await page.goto(`/app/search?q=${encodeURIComponent(DAILY)}`);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toHaveAttribute('data-task-drag-id', new RegExp(`_${dateStr(0)}$`));

    await box(page).fill(`special${TS}`);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toHaveAttribute('data-task-drag-id', new RegExp(`_${dateStr(3)}$`));

    // Renaming that occurrence must not swap the panel to another one
    await rows(page).click();
    const refetched = page.waitForResponse(r => r.url().includes('keepOccurrence'));
    await titleInput(page).fill(`Other${TS}`);
    await titleInput(page).blur();
    await refetched;
    await expect(titleInput(page)).toHaveValue(`Other${TS}`);
    await expect(rows(page)).toHaveAttribute('data-task-drag-id', new RegExp(`_${dateStr(3)}$`));
  });

  test('needs two characters, and the box can be cleared', async ({ page }) => {
    await page.goto('/app/search');
    await expect(page.getByText('Type at least 2 characters to search')).toBeVisible();
    await box(page).fill('T');
    await expect(page).toHaveURL(/\?q=T$/);
    await expect(page.getByText('Type at least 2 characters to search')).toBeVisible();

    await box(page).fill(TAGGED);
    await expect(rows(page)).toHaveCount(1);
    await page.getByTitle('Clear search').click();
    await expect(box(page)).toHaveValue('');
    await expect(box(page)).toBeFocused();
    await expect(page).toHaveURL(/\/app\/search$/);
    await expect(rows(page)).toHaveCount(0);
  });

  test('matches tag names, alone or combined with title words', async ({ page }) => {
    await page.goto(`/app/search?q=${TAG}`);
    await expect(rows(page)).toHaveCount(1);
    await expect(row(page, TAGGED)).toHaveCount(1);
    await box(page).fill(`${TAG} tagged`);
    await expect(page).toHaveURL(/tagged$/);
    await expect(row(page, TAGGED)).toHaveCount(1);
    await box(page).fill(`${TAG} movable`);
    await expect(page.getByText('No matching tasks')).toBeVisible();
  });

  test('completing a recurring task moves on to its next occurrence', async ({ page }) => {
    await page.goto(`/app/search?q=${encodeURIComponent(CHORE)}`);
    await expect(rows(page)).toHaveAttribute('data-task-drag-id', new RegExp(`_${dateStr(0)}$`));
    await rows(page).locator('button').first().click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toHaveAttribute('data-task-drag-id', new RegExp(`_${dateStr(7)}$`));
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(rows(page)).toHaveAttribute('data-task-drag-id', new RegExp(`_${dateStr(0)}$`));
  });

  test('a result can be dragged to another project', async ({ page }) => {
    await page.goto(`/app/search?q=${encodeURIComponent(MOVED)}`);
    await expect(row(page, MOVED)).toContainText(PROJECT_A);
    await row(page, MOVED).hover();
    const handle = await row(page, MOVED).locator('span').first().boundingBox();
    const target = page.locator('aside').nth(1).getByText(PROJECT_B);
    await target.scrollIntoViewIfNeeded();
    const to = await target.boundingBox();
    if (!handle || !to) throw new Error('No bounding box for drag');
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2 + 10);
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 });
    await page.mouse.up();

    await expect(page.getByText(`Task moved to ${PROJECT_B}`)).toBeVisible();
    await expect(row(page, MOVED)).toContainText(PROJECT_B);
    // The row is hidden during moves in project lists; here it stays, so it must remain visible
    await expect(row(page, MOVED)).toHaveCSS('opacity', '1');
  });

  test('opens from the mobile menu', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto('/app/today');
    await page.locator('header button').click();
    await page.locator('aside').nth(1).getByTitle('Search').click();
    await expect(page).toHaveURL(/\/app\/search$/);
    await box(page).fill(TAGGED);
    await expect(row(page, TAGGED)).toBeVisible();
    await row(page, TAGGED).click();
    await expect(titleInput(page)).toHaveValue(TAGGED);
  });

  test("never returns another user's private tasks", async ({ request }) => {
    const headers = await authHeaders(request);
    const search = async (h: Record<string, string>, params: Record<string, string>) => {
      const res = await request.get('/api/tasks/search', { headers: h, params });
      expect(res.ok()).toBeTruthy();
      return await res.json() as { id: string }[];
    };
    const [task] = await search(headers, { q: TAGGED });
    expect(task).toBeTruthy();

    const created = await request.post('/api/admin/users', {
      headers, data: { email: OUTSIDER_EMAIL, displayName: 'Search Outsider' },
    });
    expect(created.ok()).toBeTruthy();
    const { invitationToken } = await created.json();
    const accepted = await request.post('/api/auth/accept-invitation', {
      data: { token: invitationToken, newPassword: OUTSIDER_PASSWORD },
    });
    expect(accepted.ok()).toBeTruthy();

    const outsider = await authHeaders(request, OUTSIDER_EMAIL, OUTSIDER_PASSWORD);
    expect(await search(outsider, { q: TAGGED })).toEqual([]);
    // keepTaskId skips the text match, but must not skip the access check
    expect(await search(outsider, { q: TAGGED, keepTaskId: task.id })).toEqual([]);
  });
});
