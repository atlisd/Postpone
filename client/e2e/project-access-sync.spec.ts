import { test, expect, deleteProjectsByPrefix } from './fixtures';

const TEST_EMAIL = process.env.TEST_EMAIL ?? 'admin@example.com';
const TEST_PASSWORD = process.env.TEST_PASSWORD ?? 'admin123';
const PREFIX = 'AccessSync ';

test.afterAll(async ({ request }) => {
  await deleteProjectsByPrefix(request, PREFIX);
});

test('a project created on another device syncs, including its later tasks and its deletion', async ({ page, request }) => {
  await page.goto('/app/all');
  await expect(page.getByRole('button', { name: 'Refresh (connected)' })).toBeVisible();
  await page.waitForLoadState('networkidle');

  const login = await request.post('/api/auth/login', { data: { email: TEST_EMAIL, password: TEST_PASSWORD } });
  const headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
  const name = `${PREFIX}${Date.now()}`;
  const project = await (await request.post('/api/projects', { headers, data: { name } })).json();
  const sidebarProject = page.locator('aside').getByText(name);
  await expect.soft(sidebarProject).toBeVisible();
  await page.waitForLoadState('networkidle');

  // The page connected before the project existed, so it must have been added to its group.
  const title = `${name} task`;
  const res = await request.post(`/api/projects/${project.id}/tasks`, { headers, data: { title } });
  expect(res.ok()).toBeTruthy();
  await expect(page.locator('main').getByText(title)).toBeVisible();

  await request.delete(`/api/projects/${project.id}`, { headers });
  await expect(sidebarProject).toHaveCount(0);
});
