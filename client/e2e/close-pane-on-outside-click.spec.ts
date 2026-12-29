import { test, expect, deleteProjectsByPrefix } from './fixtures';
import type { APIRequestContext, Page } from '@playwright/test';

test.describe.configure({ mode: 'serial', timeout: 12_000 });

const PREFIX = 'Outside Click ';
const TS = Date.now();
const TASK_A = `Outside A ${TS}`;
const TASK_B = `Outside B ${TS}`;
const RECURRING = `Outside R ${TS}`;

let projectId: string;
let headers: Record<string, string>;

const now = new Date();
const iso = (day: number) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const TODAY = iso(now.getDate());
const EMPTY_DAY = iso(now.getDate() === 10 ? 11 : 10);

const pane = (page: Page) => page.getByText('Delete task', { exact: true });
const addDialog = (page: Page) => page.getByRole('heading', { name: /^Add task/ });

async function createTask(request: APIRequestContext, title: string) {
  const res = await request.post(`/api/projects/${projectId}/tasks`, { headers, data: { title, dueDate: TODAY } });
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json()).id as string;
}

async function openCalendar(page: Page, view: string) {
  await page.evaluate(([v, id]) => {
    localStorage.setItem('calendar-view', v);
    localStorage.setItem('calendar-project-filter', JSON.stringify([id]));
  }, [view, projectId]);
  await page.goto('/app/calendar');
  await page.locator('main').getByText(TASK_A).first().click();
  await expect(pane(page)).toBeVisible();
}

test.beforeAll(async ({ request }) => {
  await deleteProjectsByPrefix(request, PREFIX);
  const login = await request.post('/api/auth/login', {
    data: { email: process.env.TEST_EMAIL, password: process.env.TEST_PASSWORD },
  });
  headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
  const project = await request.post('/api/projects', { headers, data: { name: `${PREFIX}${TS}`, color: '#3b82f6' } });
  expect(project.ok(), await project.text()).toBeTruthy();
  projectId = (await project.json()).id;
  await createTask(request, TASK_A);
  await createTask(request, TASK_B);
});

test.afterAll(async ({ request }) => {
  await deleteProjectsByPrefix(request, PREFIX);
});

test('month: clicking a day closes the pane, and only the next click adds', async ({ page }) => {
  await openCalendar(page, 'month');
  const cell = page.locator(`[data-date="${EMPTY_DAY}"]`);
  await cell.click();
  await expect(pane(page)).toBeHidden();
  await expect(addDialog(page)).toBeHidden();
  await cell.click();
  await expect(addDialog(page)).toBeVisible();
});

test('month: clicking another task switches the pane', async ({ page }) => {
  await openCalendar(page, 'month');
  await page.locator('main').getByText(TASK_B).first().click();
  await expect(page.getByPlaceholder('Task title')).toHaveValue(TASK_B);
  await page.waitForTimeout(200);
  await expect(pane(page)).toBeVisible();
});

test('week: clicking a column closes the pane without adding', async ({ page }) => {
  await openCalendar(page, 'week');
  await page.locator('main .min-h-\\[120px\\]').first().click({ position: { x: 20, y: 110 } });
  await expect(pane(page)).toBeHidden();
  await expect(addDialog(page)).toBeHidden();
});

for (const view of ['day', 'agenda']) {
  test(`${view}: "+ Add task" only closes the pane while it is open`, async ({ page }) => {
    await openCalendar(page, view);
    const add = page.getByText('+ Add task').first();
    await add.click();
    await expect(pane(page)).toBeHidden();
    await expect(addDialog(page)).toBeHidden();
    await add.click();
    await expect(addDialog(page)).toBeVisible();
  });
}

for (const path of ['project', 'today', 'search']) {
  test(`${path} list: clicking outside closes the pane, another task switches it`, async ({ page }) => {
    await page.goto(path === 'project' ? `/app/projects/${projectId}` : path === 'today' ? '/app/today' : `/app/search?q=${TS}`);
    if (path === 'search') await page.locator('main input').first().fill(String(TS));
    const rows = page.locator('[data-task-drag-id]');
    await rows.filter({ hasText: TASK_A }).click();
    await expect(pane(page)).toBeVisible();
    await rows.filter({ hasText: TASK_B }).click();
    await page.waitForTimeout(200);
    await expect(page.locator('input.text-lg')).toHaveValue(TASK_B);
    await page.locator('main :is(h1, h2):visible').first().click();
    await expect(pane(page)).toBeHidden();
  });
}

test('clicks and drags starting inside the pane keep it open; an unsaved edit is saved on close', async ({ page }) => {
  await openCalendar(page, 'month');
  const title = page.getByPlaceholder('Task title');

  // The recurrence dropdown is portalled to <body>
  await page.getByRole('button', { name: 'Repeat', exact: true }).click();
  await page.getByRole('button', { name: 'Custom...' }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.waitForTimeout(200);
  await expect(pane(page)).toBeVisible();

  // Text selection dragged out of the title
  const box = (await title.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 200, box.y + 100, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  await expect(pane(page)).toBeVisible();

  await title.fill(`${TASK_A} edited`);
  await page.locator(`[data-date="${EMPTY_DAY}"]`).click();
  await expect(pane(page)).toBeHidden();
  await expect(page.locator('main').getByText(`${TASK_A} edited`)).toBeVisible();
});

test('changing a recurring date then clicking outside still asks which occurrences to move', async ({ page, request }) => {
  const id = await createTask(request, RECURRING);
  const res = await request.put(`/api/tasks/${id}/recurrence`, { headers, data: { rrule: 'FREQ=YEARLY' } });
  expect(res.ok(), await res.text()).toBeTruthy();
  await page.goto(`/app/projects/${projectId}`);
  await page.locator('[data-task-drag-id]').filter({ hasText: RECURRING }).click();
  const date = page.locator('input[type="text"]').and(page.locator('.flex-1.text-sm')).first();
  await date.fill(await date.inputValue().then(v => v.replace(/\d{4}/, y => String(+y + 1))));
  await page.locator('main :is(h1, h2):visible').first().click();
  await expect(page.getByText('Move Recurring Task')).toBeVisible();
  await page.getByRole('button', { name: 'Only this' }).click();
  await expect(page.getByText('Move Recurring Task')).toBeHidden();
});
