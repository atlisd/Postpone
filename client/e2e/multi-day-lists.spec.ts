import { test, expect, deleteProjectsByPrefix, setAllTasksGroupBy } from './fixtures';
import type { APIRequestContext, Locator, Page } from '@playwright/test';

// A multi-day task is one task with one completion; lists bound to dates show a row for each of its days.

const PREFIX = 'Multi-day ';
const TS = Date.now();

function dateStr(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

let headers: Record<string, string>;
let projectId: string;

async function createTask(request: APIRequestContext, title: string, data: Record<string, unknown>, rrule?: string): Promise<string> {
  const res = await request.post(`/api/projects/${projectId}/tasks`, { headers, data: { title, ...data } });
  expect(res.ok()).toBeTruthy();
  const id = (await res.json()).id;
  if (rrule) {
    expect((await request.put(`/api/tasks/${id}/recurrence`, { headers, data: { rrule } })).ok()).toBeTruthy();
  }
  return id;
}

const getTask = async (request: APIRequestContext, id: string) =>
  (await request.get(`/api/tasks/${id}`, { headers })).json();

const group = (page: Page, offset: number) => page.locator(`[data-date-group="${dateStr(offset)}"]`);
const rowIn = (scope: Page | Locator, title: string) => scope.locator('[data-task-drag-id]', { hasText: title });
const dialog = (page: Page) => page.getByRole('dialog');
const confirm = (page: Page) => dialog(page).getByRole('button', { name: 'Complete all days' });
const badges = (page: Page, title: string) => rowIn(page, title).getByTestId('multi-day');

test.describe('Multi-day tasks in lists', () => {
  test.beforeEach(async ({ request }) => {
    const login = await request.post('/api/auth/login', {
      data: { email: process.env.TEST_EMAIL, password: process.env.TEST_PASSWORD },
    });
    headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
    projectId = (await (await request.post('/api/projects', { headers, data: { name: `${PREFIX}${TS}` } })).json()).id;
  });

  test.afterEach(async ({ request }) => {
    await deleteProjectsByPrefix(request, PREFIX);
  });

  test('a running task shows its remaining days and is not overdue', async ({ page, request }) => {
    const title = `Trip ${TS}`;
    // Started yesterday morning: neither the date nor the time makes it overdue
    await createTask(request, title, {
      dueDate: dateStr(-1), endDate: dateStr(1), dueDateTime: new Date(`${dateStr(-1)}T00:01`).toISOString(),
    });

    await page.goto('/app/today');
    await expect(badges(page, title)).toHaveText(['Day 2/3']);
    await expect(rowIn(page, title)).not.toContainText('Overdue');
    await expect(page.locator('h3', { hasText: 'Overdue' })).toHaveCount(0);

    await page.goto('/app/tomorrow');
    await expect(badges(page, title)).toHaveText(['Day 3/3']);

    await page.goto('/app/next7days');
    await expect(badges(page, title)).toHaveText(['Day 2/3', 'Day 3/3']);
    await expect(rowIn(group(page, 0), title)).toBeVisible();
    await expect(rowIn(group(page, 1), title)).toBeVisible();

    await page.goto(`/app/projects/${projectId}`);
    await expect(badges(page, title)).toHaveText(['Day 2/3']);
  });

  test('a finished span is one overdue row, an upcoming one is labelled by length', async ({ page, request }) => {
    const past = `Past ${TS}`;
    const future = `Future ${TS}`;
    await createTask(request, past, { dueDate: dateStr(-5), endDate: dateStr(-2) });
    await createTask(request, future, { dueDate: dateStr(2), endDate: dateStr(4) });

    await page.goto('/app/today');
    await expect(badges(page, past)).toHaveText(['4 days']);
    await expect(rowIn(page, past)).toContainText('Overdue');
    await page.goto(`/app/projects/${projectId}`);
    await expect(badges(page, future)).toHaveText(['3 days']);
  });

  test('checking any day completes the whole task, and Undo brings it back', async ({ page, request }) => {
    const title = `Check ${TS}`;
    const id = await createTask(request, title, { dueDate: dateStr(0), endDate: dateStr(2) });
    await page.goto('/app/next7days');
    await expect(badges(page, title)).toHaveText(['Day 1/3', 'Day 2/3', 'Day 3/3']);

    await rowIn(group(page, 1), title).locator('button').first().click();
    await expect(dialog(page)).toContainText('Complete all 3 days?');
    await confirm(page).click();
    await expect(page.getByText('Task completed (all 3 days)')).toBeVisible();
    await expect(rowIn(page, title)).toHaveCount(0);
    expect((await getTask(request, id)).completedAt).not.toBeNull();

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(rowIn(page, title)).toHaveCount(3);
  });

  test('cancelling the confirmation leaves the task alone and the pane open', async ({ page, request }) => {
    const title = `Cancel ${TS}`;
    const id = await createTask(request, title, { dueDate: dateStr(0), endDate: dateStr(2) });
    await page.goto('/app/next7days');
    await rowIn(group(page, 0), title).click();
    const pane = page.getByPlaceholder('Task title');
    await expect(pane).toBeVisible();

    const tick = rowIn(group(page, 0), title).locator('button').first();
    await tick.click();
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(pane).toBeVisible();

    // "Don't show this again" only counts when the task is actually completed
    await tick.click();
    await dialog(page).getByLabel("Don't show this again").check();
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(pane).toBeVisible();
    await tick.click();
    await expect(dialog(page)).toBeVisible();
    expect((await getTask(request, id)).completedAt).toBeNull();
  });

  test('"Don\'t show this again" is remembered; single-day and overdue tasks never ask', async ({ page, request }) => {
    const [first, second, single, past] = ['First', 'Second', 'Single', 'Past'].map(n => `${n} skip ${TS}`);
    await createTask(request, first, { dueDate: dateStr(0), endDate: dateStr(2) });
    await createTask(request, second, { dueDate: dateStr(0), endDate: dateStr(2) });
    await createTask(request, single, { dueDate: dateStr(0) });
    await createTask(request, past, { dueDate: dateStr(-3), endDate: dateStr(-1) });
    await page.goto('/app/today');
    const tick = (title: string) => rowIn(page, title).locator('button').first().click();

    for (const title of [single, past]) {
      await tick(title);
      await expect(rowIn(page, title)).toHaveCount(0);
    }
    await tick(first);
    await dialog(page).getByLabel("Don't show this again").check();
    await confirm(page).click();
    await expect(rowIn(page, first)).toHaveCount(0);

    await page.reload();
    await tick(second);
    await expect(rowIn(page, second)).toHaveCount(0);
  });

  test('the calendar pane asks too', async ({ page, request }) => {
    const title = `Calendar ${TS}`;
    const id = await createTask(request, title, { dueDate: dateStr(0), endDate: dateStr(1) });
    await page.goto('/app/calendar');
    await page.getByTitle(title).first().click();
    await page.getByPlaceholder('Task title').locator('xpath=preceding::button[1]').click();
    await confirm(page).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect.poll(async () => (await getTask(request, id)).completedAt).not.toBeNull();
  });

  test('dragging a later day moves the whole task by the same distance', async ({ page, request }) => {
    const title = `Drag ${TS}`;
    const id = await createTask(request, title, { dueDate: dateStr(0), endDate: dateStr(2) });
    await createTask(request, `Anchor ${TS}`, { dueDate: dateStr(3) });
    await page.goto('/app/next7days');
    const row = rowIn(group(page, 1), title);
    await row.hover();
    const grip = (await row.locator('span[class*="cursor-grab"]').boundingBox())!;
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 8);
    await expect(page.getByTestId('task-drag-ghost')).toBeVisible();
    const target = (await group(page, 3).locator('h3').boundingBox())!;
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 15 });
    await expect(group(page, 3)).toHaveAttribute('data-drop-target', 'true');
    await expect(page.locator('[data-drop-target]')).toHaveCount(1);
    await page.mouse.up();

    await expect(rowIn(group(page, 3), title).getByTestId('multi-day')).toHaveText('Day 2/3');
    const moved = await getTask(request, id);
    expect([moved.dueDate, moved.endDate]).toEqual([dateStr(2), dateStr(4)]);
  });

  test('a recurring occurrence that began earlier is listed, and completes on its own', async ({ page, request }) => {
    const title = `Monthly ${TS}`;
    await createTask(request, title, { dueDate: dateStr(-1), endDate: dateStr(1) }, 'FREQ=WEEKLY;INTERVAL=3');
    await page.goto('/app/next7days');
    await expect(badges(page, title)).toHaveText(['Day 2/3', 'Day 3/3']);
    await rowIn(group(page, 1), title).locator('button').first().click();
    await confirm(page).click();
    await expect(rowIn(page, title)).toHaveCount(0);
    await page.goto(`/app/projects/${projectId}`);
    await expect(badges(page, title)).toHaveText(['3 days']); // the next occurrence
  });

  test('All Tasks expands days only when grouped by date', async ({ page, request }) => {
    const title = `All ${TS}`;
    await createTask(request, title, { dueDate: dateStr(1), endDate: dateStr(3) });
    const previous = await setAllTasksGroupBy(request, 'date');
    try {
      await page.goto('/app/all');
      await page.reload();
      await expect(badges(page, title)).toHaveText(['Day 1/3', 'Day 2/3', 'Day 3/3']);
      await setAllTasksGroupBy(request, 'project');
      await page.reload();
      await expect(badges(page, title)).toHaveText(['3 days']);
    } finally {
      await setAllTasksGroupBy(request, previous);
    }
  });

  test('Agenda lists every day', async ({ page, request }) => {
    const title = `Agenda ${TS}`;
    await createTask(request, title, { dueDate: dateStr(-1), endDate: dateStr(1) });
    await page.goto('/app/calendar');
    await page.locator('button', { hasText: /Month|Week|Day|Agenda/i }).last().click();
    await page.getByRole('button', { name: 'Agenda', exact: true }).last().click();
    await expect(page.locator('[data-opens-task]', { hasText: title }).getByTestId('multi-day')).toHaveText(['Day 2/3', 'Day 3/3']);
  });
});
