import { test, expect, deleteProjectsByPrefix } from './fixtures';
import type { APIRequestContext, Page } from '@playwright/test';

// Regression: All Tasks and Assigned to Me only expanded recurrences up to 90 days ahead, so
// completing the current occurrence of a yearly task made the whole series vanish from the list,
// while the project list correctly moved on to the next occurrence.

const PREFIX = 'Smart recurrence ';
const TS = Date.now();

function dateStr(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

let headers: Record<string, string>;
let projectId: string;
let userId: string;

/** Create a yearly, high-priority task assigned to the test user, so every smart list can show it. */
async function createYearly(request: APIRequestContext, title: string, offsetDays: number): Promise<string> {
  const res = await request.post(`/api/projects/${projectId}/tasks`, {
    headers,
    data: { title, dueDate: dateStr(offsetDays), priority: 3, assignedToId: userId },
  });
  expect(res.ok()).toBeTruthy();
  const id = (await res.json()).id;
  const recur = await request.put(`/api/tasks/${id}/recurrence`, { headers, data: { rrule: 'FREQ=YEARLY' } });
  expect(recur.ok()).toBeTruthy();
  return id;
}

async function openOccurrences(request: APIRequestContext, list: string, taskId: string, query = '') {
  const res = await request.get(`/api/smart-lists/${list}${query}`, { headers });
  expect(res.ok()).toBeTruthy();
  const tasks: Array<{ id: string; dueDate: string; occurrenceDate: string }> = await res.json();
  return tasks.filter(t => t.id === taskId);
}

const row = (page: Page, title: string) => page.locator('[data-task-drag-id]', { hasText: title });

async function completeRow(page: Page, title: string, taskId: string) {
  const completed = page.waitForResponse(r => r.url().includes(`/api/tasks/${taskId}/occurrences/`) && r.url().endsWith('/complete'));
  await row(page, title).locator('button').first().click();
  expect((await completed).ok()).toBeTruthy();
}

test.describe('Recurring tasks in smart lists', () => {
  test.beforeAll(async ({ request }) => {
    await deleteProjectsByPrefix(request, PREFIX);
    const login = await request.post('/api/auth/login', {
      data: { email: process.env.TEST_EMAIL, password: process.env.TEST_PASSWORD },
    });
    expect(login.ok()).toBeTruthy();
    headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
    userId = (await (await request.get('/api/auth/me', { headers })).json()).id;
    projectId = (await (await request.post('/api/projects', { headers, data: { name: `${PREFIX}${TS}` } })).json()).id;
  });
  test.afterAll(async ({ request }) => {
    await deleteProjectsByPrefix(request, PREFIX);
  });

  for (const [path, list] of [['all', 'all'], ['priority', 'priority'], ['assigned', 'assigned-to-me']]) {
    // Overdue, due today, due within the 90-day window, and first due beyond it
    for (const offset of [-14, 0, 80, 150]) {
      test(`${path}: completing a yearly task due in ${offset} days shows the next occurrence`, async ({ page, request }) => {
        const title = `Yearly ${path} ${offset}d ${TS}`;
        const taskId = await createYearly(request, title, offset);

        await page.goto(`/app/${path}`);
        await expect(row(page, title)).toHaveCount(1);
        await completeRow(page, title, taskId);

        // The API is the source of truth for which occurrence is listed; the UI must show it.
        await expect.poll(async () => (await openOccurrences(request, list, taskId)).map(t => t.dueDate > dateStr(offset + 300)))
          .toEqual([true]);
        await page.reload();
        await expect(row(page, title)).toHaveCount(1);
      });
    }

    test(`${path}: hiding overdue still shows the next occurrence of an overdue yearly task`, async ({ page, request }) => {
      const title = `Yearly hidden overdue ${path} ${TS}`;
      const taskId = await createYearly(request, title, -14);

      await page.goto(`/app/${path}`);
      await expect(row(page, title)).toHaveCount(1);
      await page.getByRole('button', { name: 'Hide overdue' }).click();
      await expect(page.getByRole('button', { name: 'Show overdue' })).toBeVisible();

      await expect.poll(async () => (await openOccurrences(request, list, taskId, '?includeOverdue=false')).map(t => t.dueDate > dateStr(0)))
        .toEqual([true]);
      await page.reload();
      await expect(row(page, title)).toHaveCount(1);
    });
  }

  test('an overdue occurrence rescheduled to tomorrow appears in Tomorrow and Next 7 Days', async ({ page, request }) => {
    const title = `Yearly rescheduled ${TS}`;
    const taskId = await createYearly(request, title, -14);
    const moved = await request.put(`/api/tasks/${taskId}/occurrences/${dateStr(-14)}/due-date`, {
      headers, data: { newDate: dateStr(1) },
    });
    expect(moved.ok()).toBeTruthy();

    for (const path of ['tomorrow', 'next7days']) {
      await page.goto(`/app/${path}`);
      await expect(row(page, title)).toHaveCount(1);
    }
  });

  test('date-bound lists do not show the far-off next occurrence', async ({ page, request }) => {
    const title = `Yearly today ${TS}`;
    const taskId = await createYearly(request, title, 0);

    await page.goto('/app/today');
    await expect(row(page, title)).toHaveCount(1);
    await completeRow(page, title, taskId);
    await expect(row(page, title)).toHaveCount(0);
    for (const list of ['today', 'tomorrow', 'next7days']) {
      expect(await openOccurrences(request, list, taskId)).toHaveLength(0);
    }
  });
});
