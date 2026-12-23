import { test, expect, deleteProjectsByPrefix } from './fixtures';
import type { APIRequestContext, Page } from '@playwright/test';

// Every smart list except Today has a show/hide overdue toggle, remembered per list.
// Tomorrow and Next 7 Days hide overdue tasks by default; the other lists show them.

const PREFIX = 'Overdue toggle ';
const TS = Date.now();
const OVERDUE = `Overdue plain ${TS}`;
const MISSED = `Missed series ${TS}`;
const TOMORROW = `Due tomorrow ${TS}`;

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
  const { accessToken } = await login.json();
  const headers = { Authorization: `Bearer ${accessToken}` };
  const me = await (await request.get('/api/auth/me', { headers })).json();
  const project = await (await request.post('/api/projects', { headers, data: { name: `${PREFIX}${TS}` } })).json();

  const create = async (title: string, offset: number) => {
    const res = await request.post(`/api/projects/${project.id}/tasks`, {
      headers,
      data: { title, dueDate: dateStr(offset), priority: 3, assignedToId: me.id },
    });
    expect(res.ok()).toBeTruthy();
    return (await res.json()).id as string;
  };
  await create(OVERDUE, -3);
  await create(TOMORROW, 1);
  // Single-occurrence series, so the only row it can produce is the missed one
  const series = await create(MISSED, -2);
  const recur = await request.put(`/api/tasks/${series}/recurrence`, { headers, data: { rrule: 'FREQ=DAILY;COUNT=1' } });
  expect(recur.ok()).toBeTruthy();
}

const row = (page: Page, title: string) => page.locator('[data-task-drag-id]', { hasText: title });

async function expectOverdue(page: Page, visible: boolean) {
  await expect(row(page, TOMORROW)).toHaveCount(1);
  await expect(row(page, OVERDUE)).toHaveCount(visible ? 1 : 0);
  await expect(row(page, MISSED)).toHaveCount(visible ? 1 : 0);
  await expect(page.getByRole('button', { name: visible ? 'Hide overdue' : 'Show overdue' })).toBeVisible();
}

test.describe('Show/hide overdue in smart lists', () => {
  test.beforeAll(async ({ request }) => {
    await deleteProjectsByPrefix(request, PREFIX);
    await seed(request);
  });
  test.afterAll(async ({ request }) => {
    await deleteProjectsByPrefix(request, PREFIX);
  });

  for (const [path, shownByDefault] of [
    ['tomorrow', false],
    ['next7days', false],
    ['all', true],
    ['priority', true],
    ['assigned', true],
  ] as const) {
    test(`${path} toggles overdue tasks and remembers the choice`, async ({ page }) => {
      await page.goto(`/app/${path}`);
      await expectOverdue(page, shownByDefault);

      await page.getByRole('button', { name: /(Show|Hide) overdue/ }).click();
      await expectOverdue(page, !shownByDefault);

      await page.reload();
      await expectOverdue(page, !shownByDefault);
    });
  }

  test('sidebar count follows the toggle, and lists keep separate preferences', async ({ page }) => {
    await page.goto('/app/tomorrow');
    await expectOverdue(page, false);
    const link = page.locator('a[href="/app/tomorrow"]', { hasText: 'Tomorrow' });
    const rows = page.locator('[data-task-drag-id]');
    await expect(link).toContainText(String(await rows.count()));

    await page.getByRole('button', { name: 'Show overdue' }).click();
    await expectOverdue(page, true);
    await expect(page.getByText('Overdue', { exact: true }).first()).toBeVisible();
    await expect(link).toContainText(String(await rows.count()));

    await page.locator('a[href="/app/next7days"]', { hasText: 'Next 7 Days' }).click();
    await expect(page.getByRole('heading', { name: 'Next 7 Days' })).toBeVisible();
    await expectOverdue(page, false);
  });

  test('Today always shows overdue and has no toggle', async ({ page }) => {
    await page.goto('/app/today');
    await expect(row(page, OVERDUE)).toHaveCount(1);
    await expect(page.getByRole('button', { name: /(Show|Hide) overdue/ })).toHaveCount(0);
  });
});
