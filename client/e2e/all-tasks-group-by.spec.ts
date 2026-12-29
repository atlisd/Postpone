import { test, expect, deleteProjectsByPrefix, setAllTasksGroupBy } from './fixtures';
import type { APIRequestContext, Page } from '@playwright/test';

// All Tasks can be grouped by project (default), date, priority or not at all, saved to the user's account.

const PREFIX = 'Group by ';
const TS = Date.now();
const PROJECT_A = `${PREFIX}A ${TS}`;
const PROJECT_B = `${PREFIX}B ${TS}`;
const LATER = `Later ${TS}`;
const UNDATED = `Undated ${TS}`;
const OVERDUE = `Late ${TS}`;
const TOMORROW = `Soon ${TS}`;

function dateStr(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function seed(request: APIRequestContext) {
  const login = await request.post('/api/auth/login', {
    data: { email: process.env.TEST_EMAIL, password: process.env.TEST_PASSWORD },
  });
  expect(login.ok()).toBeTruthy();
  const headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
  const seedProject = async (name: string, tasks: [string, number | null, number?][]) => {
    const project = await (await request.post('/api/projects', { headers, data: { name } })).json();
    for (const [title, offset, priority] of tasks) {
      const res = await request.post(`/api/projects/${project.id}/tasks`, {
        headers,
        data: { title, dueDate: offset === null ? undefined : dateStr(offset), priority },
      });
      expect(res.ok()).toBeTruthy();
    }
  };
  await seedProject(PROJECT_A, [[LATER, 5], [UNDATED, null, 3]]);
  await seedProject(PROJECT_B, [[OVERDUE, -2], [TOMORROW, 1, 1]]);
}

const row = (page: Page, title: string) => page.locator('[data-task-drag-id]', { hasText: title });
const header = (page: Page, name: string) => page.getByRole('heading', { level: 3, name, exact: true });

/** Titles of the seeded tasks, in display order. */
async function order(page: Page) {
  const texts = await page.locator('[data-task-drag-id]').allTextContents();
  const titles = [LATER, UNDATED, OVERDUE, TOMORROW];
  return texts.flatMap(t => titles.filter(title => t.includes(title)));
}

async function groupBy(page: Page, from: string, to: string) {
  await page.getByRole('button', { name: `Group by: ${from}` }).click();
  const saved = page.waitForResponse(r => r.url().endsWith('/api/auth/me') && r.request().method() === 'PUT');
  await page.getByRole('menuitemradio', { name: to }).click();
  expect((await saved).ok()).toBeTruthy();
  await expect(page.getByRole('button', { name: `Group by: ${to}` })).toBeVisible();
}

test.describe('Group by in All Tasks', () => {
  let previous = 'project';

  test.beforeAll(async ({ request }) => {
    previous = await setAllTasksGroupBy(request, 'project');
    await deleteProjectsByPrefix(request, PREFIX);
    await seed(request);
  });
  test.afterAll(async ({ request }) => {
    await setAllTasksGroupBy(request, previous);
    await deleteProjectsByPrefix(request, PREFIX);
  });

  test('switches between project, date and none, and follows the user to another device', async ({ page, browser }) => {
    await page.goto('/app/all');
    await expect(row(page, LATER)).toHaveCount(1);
    await expect(header(page, PROJECT_A)).toBeVisible();
    expect(await order(page)).toEqual([LATER, UNDATED, OVERDUE, TOMORROW]);

    await groupBy(page, 'Project', 'Date');
    for (const name of ['Overdue', 'Tomorrow', 'No date']) await expect(header(page, name)).toHaveCount(1);
    await expect(header(page, PROJECT_A)).toHaveCount(0);
    await expect(row(page, LATER)).toContainText(PROJECT_A);
    expect(await order(page)).toEqual([OVERDUE, TOMORROW, LATER, UNDATED]);

    // A fresh browser context shares no storage, like signing in on another device
    const context = await browser.newContext();
    const other = await context.newPage();
    await other.goto('/login');
    await other.getByLabel('Email').fill(process.env.TEST_EMAIL!);
    await other.getByLabel('Password').fill(process.env.TEST_PASSWORD!);
    await other.getByRole('button', { name: /sign in/i }).click();
    await expect(other).toHaveURL(/\/app/);
    await other.goto('/app/all');
    await expect(other.getByRole('button', { name: 'Group by: Date' })).toBeVisible();
    await expect(header(other, 'No date')).toHaveCount(1);
    await context.close();

    await groupBy(page, 'Date', 'None');
    for (const name of ['Overdue', 'Tomorrow', 'No date', PROJECT_A]) await expect(header(page, name)).toHaveCount(0);
    expect(await order(page)).toEqual([OVERDUE, TOMORROW, LATER, UNDATED]);
  });

  test('groups by priority, highest first, then by due date', async ({ page, request }) => {
    await setAllTasksGroupBy(request, 'project');
    await page.goto('/app/all');
    await expect(row(page, LATER)).toHaveCount(1);
    await groupBy(page, 'Project', 'Priority');
    for (const name of ['High', 'Low', 'No priority']) await expect(header(page, name)).toHaveCount(1);
    await expect(row(page, UNDATED)).toContainText(PROJECT_A);
    expect(await order(page)).toEqual([UNDATED, TOMORROW, OVERDUE, LATER]);

    await page.reload();
    await expect(page.getByRole('button', { name: 'Group by: Priority' })).toBeVisible();
    await expect(header(page, 'No priority')).toHaveCount(1);
  });

  test('groups collapse, and stay collapsed after a reload', async ({ page, request }) => {
    await setAllTasksGroupBy(request, 'project');
    await page.goto('/app/all');
    const toggle = header(page, PROJECT_A).getByRole('button');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toContainText('2');
    expect(await order(page)).toEqual([OVERDUE, TOMORROW]);

    await page.reload();
    await expect(row(page, TOMORROW)).toHaveCount(1);
    expect(await order(page)).toEqual([OVERDUE, TOMORROW]);

    // Collapsing is tracked per grouping
    await groupBy(page, 'Project', 'Date');
    expect(await order(page)).toEqual([OVERDUE, TOMORROW, LATER, UNDATED]);
    await groupBy(page, 'Date', 'Project');

    await toggle.click();
    expect(await order(page)).toEqual([LATER, UNDATED, OVERDUE, TOMORROW]);
  });

  test('is only offered in All Tasks', async ({ page }) => {
    await page.goto('/app/next7days');
    await expect(row(page, TOMORROW)).toHaveCount(1);
    await expect(page.getByRole('button', { name: /^Group by:/ })).toHaveCount(0);
  });
});
