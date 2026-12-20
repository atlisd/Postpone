import { test, expect } from './fixtures';
import type { APIRequestContext } from '@playwright/test';

// Bounded recurring series (COUNT or UNTIL) show an "N left" / "Last occurrence" badge on each
// occurrence. Counts include the occurrence itself, skip skipped occurrences, and are capped at
// 99 ("99+ left"). Open-ended series show no badge.

const TS = Date.now();
const PROJECT_NAME = `Remaining ${TS}`;

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function dateStr(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function apiToken(request: APIRequestContext): Promise<string> {
  const res = await request.post('/api/auth/login', {
    data: {
      email: process.env.TEST_EMAIL ?? 'admin@example.com',
      password: process.env.TEST_PASSWORD ?? 'admin123',
    },
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).accessToken;
}

let projectId = '';
let token = '';

async function createSeries(request: APIRequestContext, title: string, rrule: string): Promise<string> {
  const headers = { Authorization: `Bearer ${token}` };
  const created = await request.post(`/api/projects/${projectId}/tasks`, {
    headers,
    data: { title, dueDate: dateStr() },
  });
  expect(created.ok()).toBeTruthy();
  const id = (await created.json()).id;
  const recur = await request.put(`/api/tasks/${id}/recurrence`, { headers, data: { rrule } });
  expect(recur.ok()).toBeTruthy();
  return id;
}

/** Badge texts of a series' occurrence rows in the Next 7 Days list, in date order. */
async function badgesFor(page: import('@playwright/test').Page, title: string): Promise<string[]> {
  const rows = page.locator('[data-task-drag-id]', { hasText: title });
  await expect(rows.first()).toBeVisible({ timeout: 5000 });
  const count = await rows.count();
  const texts: string[] = [];
  for (let i = 0; i < count; i++) {
    const badge = rows.nth(i).getByTestId('remaining-occurrences');
    texts.push((await badge.count()) ? (await badge.innerText()).trim() : '');
  }
  return texts;
}

test.describe.configure({ mode: 'serial' });

test.describe('Remaining occurrences badge', () => {
  test.beforeAll(async ({ request }) => {
    token = await apiToken(request);
    const res = await request.post('/api/projects', {
      headers: { Authorization: `Bearer ${token}` },
      data: { name: PROJECT_NAME },
    });
    expect(res.ok()).toBeTruthy();
    projectId = (await res.json()).id;
  });

  test.afterAll(async ({ request }) => {
    if (projectId) {
      await request.delete(`/api/projects/${projectId}`, { headers: { Authorization: `Bearer ${token}` } });
    }
  });

  test('COUNT series counts down to "Last occurrence"', async ({ page, request }) => {
    const title = `Count3 ${TS}`;
    await createSeries(request, title, 'FREQ=DAILY;COUNT=3');
    await page.goto('/app/next7days');
    expect(await badgesFor(page, title)).toEqual(['3 left', '2 left', 'Last occurrence']);
  });

  test('UNTIL series counts down to "Last occurrence"', async ({ page, request }) => {
    const title = `Until ${TS}`;
    const until = dateStr(2).replaceAll('-', '');
    await createSeries(request, title, `FREQ=DAILY;UNTIL=${until}`);
    await page.goto('/app/next7days');
    expect(await badgesFor(page, title)).toEqual(['3 left', '2 left', 'Last occurrence']);
  });

  test('skipped occurrences are not counted', async ({ page, request }) => {
    const title = `Skip ${TS}`;
    const id = await createSeries(request, title, 'FREQ=DAILY;COUNT=4');
    const skip = await request.delete(`/api/tasks/${id}/occurrences/${dateStr(1)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(skip.ok()).toBeTruthy();
    await page.goto('/app/next7days');
    expect(await badgesFor(page, title)).toEqual(['3 left', '2 left', 'Last occurrence']);
  });

  test('long series are capped at "99+ left"', async ({ page, request }) => {
    const title = `Count100 ${TS}`;
    await createSeries(request, title, 'FREQ=DAILY;COUNT=100');
    await page.goto('/app/next7days');
    const badges = await badgesFor(page, title);
    expect(badges.slice(0, 3)).toEqual(['99+ left', '99 left', '98 left']);
  });

  test('open-ended series show no badge', async ({ page, request }) => {
    const title = `Open ${TS}`;
    await createSeries(request, title, 'FREQ=DAILY');
    await page.goto('/app/next7days');
    const badges = await badgesFor(page, title);
    expect(badges.length).toBeGreaterThan(0);
    expect(badges.every(b => b === '')).toBeTruthy();
  });
});
