import { test, expect, deleteProjectsByPrefix } from './fixtures';
import type { APIRequestContext, Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

const PREFIX = 'Recurring Past Date ';
const TITLE = 'Water the plants';

function dateOffset(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Creates a project with one weekly task due today, and returns a reader for its open occurrence. */
async function seed(request: APIRequestContext) {
  const login = await request.post('/api/auth/login', {
    data: { email: process.env.TEST_EMAIL, password: process.env.TEST_PASSWORD },
  });
  const headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
  const project = await (await request.post('/api/projects', {
    headers, data: { name: `${PREFIX}${Date.now()}`, color: '#3b82f6' },
  })).json();
  const task = await (await request.post(`/api/projects/${project.id}/tasks`, {
    headers, data: { title: TITLE, dueDate: dateOffset(0) },
  })).json();
  const res = await request.put(`/api/tasks/${task.id}/recurrence`, { headers, data: { rrule: 'FREQ=WEEKLY' } });
  expect(res.ok()).toBeTruthy();

  const tasks = async () => (await request.get(`/api/projects/${project.id}/tasks`, { headers })).json();
  return { projectId: project.id as string, taskId: task.id as string, tasks };
}

async function changeDate(page: Page, projectId: string, newDate: string) {
  await page.goto(`/app/projects/${projectId}`);
  await page.getByText(TITLE).first().click();
  await expect(page.getByPlaceholder('Task title')).toBeVisible();
  const input = page.getByRole('button', { name: 'Pick date' }).first().locator('xpath=preceding-sibling::input');
  await input.fill(newDate);
  await input.press('Enter');
  await expect(page.getByText('Move Recurring Task')).toBeVisible();
  return input;
}

test.describe('Moving a recurring task into the past from the detail panel', () => {
  test.beforeEach(async ({ request }) => deleteProjectsByPrefix(request, PREFIX));
  test.afterAll(async ({ request }) => deleteProjectsByPrefix(request, PREFIX));

  test('"This and following" moves the whole series when it is the first occurrence', async ({ page, request }) => {
    const { projectId, taskId, tasks } = await seed(request);
    await changeDate(page, projectId, dateOffset(-10));
    await page.getByRole('button', { name: 'This and following' }).click();

    await expect.poll(async () => (await tasks()).map((t: { id: string; dueDate: string; occurrenceDate: string; rrule: string }) =>
      [t.id, t.dueDate, t.occurrenceDate, t.rrule]))
      .toEqual([[taskId, dateOffset(-10), dateOffset(-10), 'FREQ=WEEKLY']]);
    await expect(page.getByText('Move Recurring Task')).not.toBeVisible();
  });

  test('"Only this" moves just the one occurrence', async ({ page, request }) => {
    const { projectId, tasks } = await seed(request);
    await changeDate(page, projectId, dateOffset(-3));
    await page.getByRole('button', { name: 'Only this' }).click();

    await expect.poll(async () => (await tasks()).map((t: { dueDate: string; occurrenceDate: string }) =>
      [t.dueDate, t.occurrenceDate]))
      .toEqual([[dateOffset(-3), dateOffset(0)]]);
  });

  test('cancel restores the original date', async ({ page, request }) => {
    const { projectId, tasks } = await seed(request);
    await page.goto(`/app/projects/${projectId}`);
    await page.getByText(TITLE).first().click();
    const input = page.getByRole('button', { name: 'Pick date' }).first().locator('xpath=preceding-sibling::input');
    const before = await input.inputValue();
    await changeDate(page, projectId, dateOffset(-3));
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();

    await expect(page.getByText('Move Recurring Task')).not.toBeVisible();
    await expect(input).toHaveValue(before);
    expect((await tasks())[0].dueDate).toBe(dateOffset(0));
  });
});
