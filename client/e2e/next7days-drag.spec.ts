import { test, expect, deleteProjectsByPrefix } from './fixtures';
import type { APIRequestContext, Locator, Page } from '@playwright/test';

// Dragging tasks between the date groups of Next 7 Days.

const PREFIX = 'Next7 drag ';
const TS = Date.now();

function dateStr(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

let headers: Record<string, string>;
let projectId: string;
let otherProjectId: string;

type Task = { id: string; projectId: string; dueDate: string; endDate: string | null; dueDateTime: string | null; occurrenceDate: string | null };

async function createTask(request: APIRequestContext, title: string, data: Record<string, unknown>, rrule?: string): Promise<string> {
  const res = await request.post(`/api/projects/${projectId}/tasks`, { headers, data: { title, ...data } });
  expect(res.ok()).toBeTruthy();
  const id = (await res.json()).id;
  if (rrule) {
    expect((await request.put(`/api/tasks/${id}/recurrence`, { headers, data: { rrule } })).ok()).toBeTruthy();
  }
  return id;
}

async function getTask(request: APIRequestContext, id: string): Promise<Task> {
  return (await request.get(`/api/tasks/${id}`, { headers })).json();
}

/** Due dates of the project's rows in the list, by title. */
async function listedDates(request: APIRequestContext, title: string): Promise<string[]> {
  const tasks = await (await request.get('/api/smart-lists/next7days', { headers })).json();
  return tasks.filter((t: { title: string }) => t.title === title).map((t: Task) => t.dueDate);
}

const group = (page: Page, offset: number) => page.locator(`[data-date-group="${dateStr(offset)}"]`);
const rowIn = (scope: Page | Locator, title: string) => scope.locator('[data-task-drag-id]', { hasText: title });

/** Press the row's grip and carry it to the target, without releasing. */
async function dragOver(page: Page, row: Locator, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  await row.scrollIntoViewIfNeeded();
  await row.hover();
  const grip = (await row.locator('span[class*="cursor-grab"]').boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 8);
  await expect(page.getByTestId('task-drag-ghost')).toBeVisible();
  // Near the list's edges auto-scroll moves the target, so keep aiming until it holds still
  let aimed = '';
  for (let i = 0; i < 15; i++) {
    const box = (await target.boundingBox())!;
    if (JSON.stringify(box) === aimed) return;
    aimed = JSON.stringify(box);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: i === 0 ? 15 : 3 });
    await page.waitForTimeout(150);
  }
  throw new Error('Drop target never settled');
}

async function drop(page: Page) {
  await page.mouse.up();
  // dnd-kit swallows clicks for 50 ms after a drop, and Playwright is fast enough to hit that
  await page.waitForTimeout(100);
}

async function openList(page: Page) {
  await page.goto('/app/next7days');
  await expect(rowIn(group(page, 1), `Anchor tomorrow ${TS}`)).toBeVisible();
}

test.describe('Next 7 Days drag between dates', () => {
  test.beforeAll(async ({ request }) => {
    await deleteProjectsByPrefix(request, PREFIX);
    const login = await request.post('/api/auth/login', {
      data: { email: process.env.TEST_EMAIL, password: process.env.TEST_PASSWORD },
    });
    expect(login.ok()).toBeTruthy();
    headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
    const createProject = async (name: string) =>
      (await (await request.post('/api/projects', { headers, data: { name } })).json()).id;
    projectId = await createProject(`${PREFIX}${TS}`);
    otherProjectId = await createProject(`${PREFIX}other ${TS}`);
    // One task on each date used below, so its group is there to drop on
    await createTask(request, `Anchor today ${TS}`, { dueDate: dateStr(0) });
    await createTask(request, `Anchor tomorrow ${TS}`, { dueDate: dateStr(1) });
    await createTask(request, `Anchor later ${TS}`, { dueDate: dateStr(3) });
  });

  test.afterAll(async ({ request }) => {
    await deleteProjectsByPrefix(request, PREFIX);
  });

  test('Today to Tomorrow updates the date, and only the target group is highlighted', async ({ page, request }) => {
    const title = `Simple ${TS}`;
    const id = await createTask(request, title, { dueDate: dateStr(0) });
    await openList(page);

    await dragOver(page, rowIn(page, title), rowIn(group(page, 1), `Anchor tomorrow ${TS}`));
    await expect(group(page, 1)).toHaveAttribute('data-drop-target', 'true');
    await expect(page.locator('[data-drop-target]')).toHaveCount(1);
    await drop(page);

    await expect(rowIn(group(page, 1), title)).toBeVisible();
    await expect(rowIn(page, title)).toHaveCount(1);
    await expect(page.locator('[data-drop-target]')).toHaveCount(0);
    await expect(page.getByTestId('task-drag-ghost')).toHaveCount(0);
    expect((await getTask(request, id)).dueDate).toBe(dateStr(1));
    // The release must not count as a click on the row
    await expect(page.getByPlaceholder('Task title')).toHaveCount(0);

    await page.reload();
    await expect(rowIn(group(page, 1), title)).toBeVisible();
  });

  test('a later date back to Today, dropped on the header', async ({ page, request }) => {
    const title = `Backwards ${TS}`;
    const id = await createTask(request, title, { dueDate: dateStr(3) });
    await openList(page);
    await dragOver(page, rowIn(page, title), group(page, 0).locator('h3'));
    await drop(page);
    await expect(rowIn(group(page, 0), title)).toBeVisible();
    expect((await getTask(request, id)).dueDate).toBe(dateStr(0));
  });

  test('a collapsed group accepts drops', async ({ page, request }) => {
    const title = `Collapsed ${TS}`;
    const id = await createTask(request, title, { dueDate: dateStr(0) });
    await openList(page);
    const header = group(page, 1).locator('h3 button');
    await header.click();
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    await dragOver(page, rowIn(page, title), header);
    await drop(page);
    await expect(rowIn(page, title)).toHaveCount(0);
    expect((await getTask(request, id)).dueDate).toBe(dateStr(1));
    await header.click();
    await expect(rowIn(group(page, 1), title)).toBeVisible();
  });

  test('keeps the time of day and the duration', async ({ page, request }) => {
    const title = `Timed ${TS}`;
    const at = new Date(`${dateStr(0)}T23:30`);
    const id = await createTask(request, title, { dueDate: dateStr(0), endDate: dateStr(2), dueDateTime: at.toISOString() });
    await openList(page);
    await dragOver(page, rowIn(group(page, 0), title), group(page, 3).locator('h3'));
    await drop(page);
    await expect(rowIn(group(page, 3), title)).toBeVisible();

    await expect(rowIn(group(page, 0), title)).toHaveCount(0);
    const moved = await getTask(request, id);
    expect(moved.dueDate).toBe(dateStr(3));
    expect(moved.endDate).toBe(dateStr(5));
    expect(new Date(moved.dueDateTime!).getTime()).toBe(new Date(`${dateStr(3)}T23:30`).getTime());
  });

  test('an overdue task can be moved to Today, but nothing can be dropped on Overdue', async ({ page, request }) => {
    const title = `Late ${TS}`;
    const id = await createTask(request, title, { dueDate: dateStr(-2) });
    await page.evaluate(() => localStorage.setItem('smartlist-show-overdue:next7days', '1'));
    await openList(page);

    await dragOver(page, rowIn(page, `Anchor today ${TS}`), rowIn(page, title));
    await expect(page.locator('[data-drop-target]')).toHaveCount(0);
    await drop(page);
    expect(await listedDates(request, `Anchor today ${TS}`)).toEqual([dateStr(0)]);

    await dragOver(page, rowIn(page, title), group(page, 0).locator('h3'));
    await drop(page);
    await expect(rowIn(group(page, 0), title)).toBeVisible();
    expect((await getTask(request, id)).dueDate).toBe(dateStr(0));
  });

  test('Escape, the same date and the page header all leave the task alone', async ({ page, request }) => {
    const title = `Unmoved ${TS}`;
    const id = await createTask(request, title, { dueDate: dateStr(0) });
    await openList(page);
    const writes: string[] = [];
    page.on('request', r => { if (r.method() === 'PUT' && r.url().includes('/api/tasks/')) writes.push(r.url()); });
    const row = rowIn(page, title);

    await dragOver(page, row, group(page, 1).locator('h3'));
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('task-drag-ghost')).toHaveCount(0);
    await drop(page);

    await dragOver(page, row, rowIn(page, `Anchor today ${TS}`));
    await expect(page.locator('[data-drop-target]')).toHaveCount(0);
    await drop(page);

    await dragOver(page, row, page.getByRole('heading', { name: 'Next 7 Days' }));
    await drop(page);

    await page.waitForTimeout(500);
    expect(writes).toEqual([]);
    expect((await getTask(request, id)).dueDate).toBe(dateStr(0));
  });

  test('a group scrolled out of view does not catch drops on the page header', async ({ page, request }) => {
    const title = `Clipped ${TS}`;
    const id = await createTask(request, title, { dueDate: dateStr(3) });
    await page.setViewportSize({ width: 1280, height: 420 });
    await openList(page);
    const row = rowIn(page, title);
    await row.scrollIntoViewIfNeeded();
    await group(page, 0).evaluate(el => { el.parentElement!.scrollTop = 80; });
    // Today's group now reaches up behind the add-task input, where the task will be dropped
    const addBox = (await page.getByPlaceholder('Add a task...').boundingBox())!;
    const dropY = addBox.y + addBox.height / 2;
    const groupBox = (await group(page, 0).boundingBox())!;
    expect(groupBox.y).toBeLessThan(dropY);
    expect(groupBox.y + groupBox.height).toBeGreaterThan(dropY);

    await row.hover();
    const grip = (await row.locator('span[class*="cursor-grab"]').boundingBox())!;
    await page.mouse.move(grip.x + 7, grip.y + 7);
    await page.mouse.down();
    await page.mouse.move(grip.x + 7, grip.y - 5);
    await page.mouse.move(addBox.x + 100, dropY, { steps: 4 });
    await expect(page.locator('[data-drop-target]')).toHaveCount(0);
    await drop(page);
    await page.waitForTimeout(500);
    expect((await getTask(request, id)).dueDate).toBe(dateStr(3));
  });

  test('a recurring occurrence asks for scope; cancel and "Only this"', async ({ page, request }) => {
    const title = `Weekly ${TS}`;
    await createTask(request, title, { dueDate: dateStr(0) }, 'FREQ=WEEKLY');
    await openList(page);
    const today = rowIn(group(page, 0), title);

    await dragOver(page, today, group(page, 1).locator('h3'));
    await drop(page);
    await expect(page.getByText('Move Recurring Task')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(today).toBeVisible();
    expect(await listedDates(request, title)).toEqual([dateStr(0), dateStr(7)]);

    await dragOver(page, today, group(page, 1).locator('h3'));
    await drop(page);
    await page.getByRole('button', { name: 'Only this' }).click();
    await expect(rowIn(group(page, 1), title)).toBeVisible();
    expect(await listedDates(request, title)).toEqual([dateStr(1), dateStr(7)]);
  });

  test('"This and following" shifts the rest of the series', async ({ page, request }) => {
    const title = `Series ${TS}`;
    await createTask(request, title, { dueDate: dateStr(-6) }, 'FREQ=WEEKLY');
    await openList(page);
    await dragOver(page, rowIn(group(page, 1), title), group(page, 3).locator('h3'));
    await drop(page);
    await page.getByRole('button', { name: 'This and following' }).click();
    await expect(rowIn(group(page, 3), title)).toBeVisible();
    expect(await listedDates(request, title)).toEqual([dateStr(3)]);
  });

  test('"Show empty dates" lists every date, and a task can be dropped on an empty one', async ({ page, request }) => {
    const title = `To empty ${TS}`;
    const id = await createTask(request, title, { dueDate: dateStr(0) });
    await openList(page);
    const allDates = [0, 1, 2, 3, 4, 5, 6, 7].map(dateStr);
    const shownDates = () => page.locator('[data-date-group]').evaluateAll(els => els.map(el => (el as HTMLElement).dataset.dateGroup));
    const before = await shownDates();
    const empty = allDates.findLast(d => !before.includes(d))!;
    expect(empty).toBeTruthy();

    await page.getByRole('button', { name: 'Show empty dates' }).click();
    expect(await shownDates()).toEqual(allDates);
    const target = page.locator(`[data-date-group="${empty}"]`);
    await expect(target).toContainText('No tasks');

    await dragOver(page, rowIn(page, title), target.locator('h3'));
    await expect(target).toHaveAttribute('data-drop-target', 'true');
    await drop(page);
    await expect(rowIn(target, title)).toBeVisible();
    await expect(target).not.toContainText('No tasks');
    expect((await getTask(request, id)).dueDate).toBe(empty);

    // Remembered on this device, until hidden again
    await page.reload();
    await expect(rowIn(target, title)).toBeVisible();
    expect(await shownDates()).toEqual(allDates);
    await page.getByRole('button', { name: 'Hide empty dates' }).click();
    expect(await shownDates()).toEqual([...before, empty].sort());
  });

  test('dropping on a sidebar project still moves the task there and keeps its date', async ({ page, request }) => {
    const title = `To project ${TS}`;
    const id = await createTask(request, title, { dueDate: dateStr(0) });
    await openList(page);
    await dragOver(page, rowIn(page, title), page.locator('aside a', { hasText: `${PREFIX}other ${TS}` }));
    await drop(page);
    await expect(page.getByText(/^Task moved to/)).toBeVisible();
    const moved = await getTask(request, id);
    expect(moved.projectId).toBe(otherProjectId);
    expect(moved.dueDate).toBe(dateStr(0));
  });
});
