import { test, expect, deleteProjectsByPrefix } from './fixtures';
import type { APIRequestContext, Page } from '@playwright/test';

// Regression: dragging a task in the calendar changed only its due date. The time stayed on the old
// date (so reminders and the countdown did too), and a multi-day task kept its old end date.

const PREFIX = 'Cal drag time ';
const TS = Date.now();

/** A day of the current month. Mid-month days are in the month grid whatever day the suite runs. */
function day(n: number): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(n).padStart(2, '0')}`;
}

let headers: Record<string, string>;
let projectId: string;

async function createTask(request: APIRequestContext, title: string, data: Record<string, unknown>): Promise<string> {
  const res = await request.post(`/api/projects/${projectId}/tasks`, { headers, data: { title, ...data } });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).id;
}

/** Drag the task's chip to another day in month view and return the task as saved. */
async function dragToDay(page: Page, request: APIRequestContext, id: string, title: string, from: string, to: string) {
  await page.evaluate(project => {
    localStorage.setItem('calendar-view', 'month');
    localStorage.setItem('calendar-project-filter', JSON.stringify([project]));
  }, projectId);
  await page.goto('/app/calendar');
  const chip = page.locator(`[data-date="${from}"] [data-task-chip]`, { hasText: title });
  await expect(chip).toBeVisible();
  const source = (await chip.boundingBox())!;
  const target = (await page.locator(`[data-date="${to}"]`).boundingBox())!;

  const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(`/api/tasks/${id}`));
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2 + 8);
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 15 });
  await page.mouse.up();
  expect((await saved).ok()).toBeTruthy();
  await expect(page.locator(`[data-date="${to}"] [data-task-chip]`, { hasText: title })).toBeVisible();
  return (await request.get(`/api/tasks/${id}`, { headers })).json();
}

test.describe('Calendar drag keeps time and duration', () => {
  test.beforeAll(async ({ request }) => {
    await deleteProjectsByPrefix(request, PREFIX);
    const login = await request.post('/api/auth/login', {
      data: { email: process.env.TEST_EMAIL, password: process.env.TEST_PASSWORD },
    });
    expect(login.ok()).toBeTruthy();
    headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
    projectId = (await (await request.post('/api/projects', { headers, data: { name: `${PREFIX}${TS}` } })).json()).id;
  });

  test.afterAll(async ({ request }) => {
    await deleteProjectsByPrefix(request, PREFIX);
  });

  test('a timed task keeps its time of day on the new date', async ({ page, request }) => {
    const title = `Timed ${TS}`;
    const id = await createTask(request, title, { dueDate: day(10), dueDateTime: new Date(`${day(10)}T14:30`).toISOString() });
    const moved = await dragToDay(page, request, id, title, day(10), day(12));
    expect(moved.dueDate).toBe(day(12));
    expect(new Date(moved.dueDateTime).getTime()).toBe(new Date(`${day(12)}T14:30`).getTime());
  });

  test('a multi-day task keeps its length', async ({ page, request }) => {
    const title = `Trip ${TS}`;
    const id = await createTask(request, title, { dueDate: day(14), endDate: day(16) });
    const moved = await dragToDay(page, request, id, title, day(14), day(18));
    expect(moved.dueDate).toBe(day(18));
    expect(moved.endDate).toBe(day(20));
    expect(moved.dueDateTime).toBeNull();
  });
});
