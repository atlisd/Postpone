import { test as base, expect } from '@playwright/test';

const TEST_EMAIL = process.env.TEST_EMAIL || 'test@example.com';
const TEST_PASSWORD = process.env.TEST_PASSWORD || 'TestPassword123!';

export const test = base.extend<{ authenticatedPage: ReturnType<typeof base['extend']> }>({
  page: async ({ page }, use) => {
    page.on('console', msg => {
      const t = msg.text();
      if (t.startsWith('[DnD]')) console.log('BRW:', t);
    });
    // Log in before each test
    await page.goto('/login');
    await page.getByLabel('Email').fill(TEST_EMAIL);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/app/, { timeout: 10000 });
    await use(page);
    // Teardown: logout to clean up refresh tokens and prevent reuse detection
    await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST', credentials: 'include' })).catch(() => {});
  },
});

export { expect };

/**
 * Delete every project whose name starts with one of the given prefixes, via the API.
 *
 * Use this for afterAll/beforeAll cleanup instead of clicking through the sidebar: a fresh
 * login restores the last route (often /app/calendar, where the sidebar is collapsed to
 * icons), so UI-based cleanup silently finds nothing and test projects pile up across runs.
 */
export async function deleteProjectsByPrefix(
  request: import('@playwright/test').APIRequestContext,
  ...prefixes: string[]
): Promise<void> {
  const loginRes = await request.post('/api/auth/login', {
    data: { email: TEST_EMAIL, password: TEST_PASSWORD },
  });
  if (!loginRes.ok()) throw new Error(`cleanup login failed: ${loginRes.status()}`);
  const headers = { Authorization: `Bearer ${(await loginRes.json()).accessToken}` };

  const projectsRes = await request.get('/api/projects', { headers });
  if (!projectsRes.ok()) throw new Error(`cleanup project list failed: ${projectsRes.status()}`);
  const projects: Array<{ id: string; name: string }> = await projectsRes.json();
  for (const p of projects.filter(p => prefixes.some(prefix => p.name.startsWith(prefix)))) {
    await request.delete(`/api/projects/${p.id}`, { headers });
  }
}

/**
 * Set the test account's "Hide completed in calendar" preference via the API and return the
 * previous value, so a spec can restore it in afterAll. AppName is re-sent because
 * PUT /api/auth/me assigns it unconditionally (omitting it would clear it).
 */
export async function setHideCompletedInCalendar(
  request: import('@playwright/test').APIRequestContext,
  value: boolean,
): Promise<boolean> {
  const loginRes = await request.post('/api/auth/login', {
    data: { email: TEST_EMAIL, password: TEST_PASSWORD },
  });
  if (!loginRes.ok()) throw new Error(`preference login failed: ${loginRes.status()}`);
  const headers = { Authorization: `Bearer ${(await loginRes.json()).accessToken}` };

  const me = await (await request.get('/api/auth/me', { headers })).json();
  const res = await request.put('/api/auth/me', {
    headers,
    data: { hideCompletedInCalendar: value, appName: me.appName ?? null },
  });
  if (!res.ok()) throw new Error(`preference update failed: ${res.status()}`);
  return !!me.hideCompletedInCalendar;
}

/** Set the test account's All Tasks grouping via the API and return the previous value. */
export async function setAllTasksGroupBy(
  request: import('@playwright/test').APIRequestContext,
  value: string,
): Promise<string> {
  const loginRes = await request.post('/api/auth/login', {
    data: { email: TEST_EMAIL, password: TEST_PASSWORD },
  });
  if (!loginRes.ok()) throw new Error(`preference login failed: ${loginRes.status()}`);
  const headers = { Authorization: `Bearer ${(await loginRes.json()).accessToken}` };

  const me = await (await request.get('/api/auth/me', { headers })).json();
  const res = await request.put('/api/auth/me', {
    headers,
    data: { allTasksGroupBy: value, appName: me.appName ?? null },
  });
  if (!res.ok()) throw new Error(`preference update failed: ${res.status()}`);
  return me.allTasksGroupBy;
}
