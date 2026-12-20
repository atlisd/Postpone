import { test, expect, type APIRequestContext } from '@playwright/test';

// Uses a freshly invited user (no tags yet) instead of the shared admin fixture login.
const ADMIN_EMAIL = process.env.TEST_EMAIL ?? 'admin@example.com';
const ADMIN_PASSWORD = process.env.TEST_PASSWORD ?? 'admin123';
const NEW_USER_EMAIL = 'pw-new-tag-user@example.com';
const NEW_USER_PASSWORD = 'NewTagUser123!';

async function login(request: APIRequestContext, email: string, password: string): Promise<string> {
  const res = await request.post('/api/auth/login', { data: { email, password } });
  if (!res.ok()) throw new Error(`login failed for ${email}: ${res.status()}`);
  return (await res.json()).accessToken;
}

async function deleteNewUser(request: APIRequestContext): Promise<void> {
  const token = await login(request, ADMIN_EMAIL, ADMIN_PASSWORD);
  const headers = { Authorization: `Bearer ${token}` };
  const users: Array<{ id: string; email: string }> = await (await request.get('/api/admin/users', { headers })).json();
  const user = users.find(u => u.email === NEW_USER_EMAIL);
  if (!user) return;
  // Users who created tasks can't be deleted (tasks.CreatedById is Restrict), so these
  // tests never submit a task. Fail loudly rather than leave the user behind.
  const res = await request.delete(`/api/admin/users/${user.id}`, { headers });
  if (!res.ok()) throw new Error(`deleting ${NEW_USER_EMAIL} failed: ${res.status()}`);
}

test.describe('Add task: new tag from # listbox', () => {
  test.describe.configure({ mode: 'serial' });

  let inboxId: string;
  let userToken: string;

  test.beforeAll(async ({ request }) => {
    await deleteNewUser(request);

    const adminToken = await login(request, ADMIN_EMAIL, ADMIN_PASSWORD);
    const created = await request.post('/api/admin/users', {
      headers: { Authorization: `Bearer ${adminToken}` },
      data: { email: NEW_USER_EMAIL, displayName: 'New Tag User' },
    });
    expect(created.ok()).toBeTruthy();
    const { invitationToken } = await created.json();

    const accepted = await request.post('/api/auth/accept-invitation', {
      data: { token: invitationToken, newPassword: NEW_USER_PASSWORD },
    });
    expect(accepted.ok()).toBeTruthy();

    userToken = await login(request, NEW_USER_EMAIL, NEW_USER_PASSWORD);
    const headers = { Authorization: `Bearer ${userToken}` };
    const tags: unknown[] = await (await request.get('/api/tags', { headers })).json();
    expect(tags).toHaveLength(0);
    const projects: Array<{ id: string; isInbox: boolean }> = await (await request.get('/api/projects', { headers })).json();
    inboxId = projects.find(p => p.isInbox)!.id;
  });

  test.afterAll(async ({ request }) => {
    await deleteNewUser(request);
  });

  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(NEW_USER_EMAIL);
    await page.getByLabel('Password').fill(NEW_USER_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/app/, { timeout: 10000 });
    await page.goto(`/app/projects/${inboxId}`);
  });

  test.afterEach(async ({ page }) => {
    await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST', credentials: 'include' })).catch(() => {});
  });

  test('user with no tags can create one from a bare # via click', async ({ page, request }) => {
    const input = page.getByPlaceholder('Add a task...');
    await input.click();
    await input.pressSequentially('Buy milk #');

    const listbox = page.getByRole('listbox');
    await expect(listbox).toBeVisible();
    // No existing tags: "New tag" is the only option.
    await expect(listbox.getByRole('option')).toHaveCount(1);
    await listbox.getByRole('option', { name: 'New tag' }).click();

    const nameInput = page.getByLabel('New tag name');
    await expect(nameInput).toBeFocused();
    await nameInput.fill('groceries');
    await nameInput.press('Enter');

    // Tag chip is attached, the `#` token is gone, focus is back in the task input.
    await expect(page.getByRole('button', { name: 'Remove tag groceries' })).toBeVisible();
    await expect(input).toHaveValue('Buy milk ');
    await expect(input).toBeFocused();
    await expect(listbox).toBeHidden();

    const headers = { Authorization: `Bearer ${userToken}` };
    const tags: Array<{ name: string }> = await (await request.get('/api/tags', { headers })).json();
    expect(tags.map(t => t.name)).toEqual(['groceries']);
  });

  test('bare # + Enter opens the new tag field; existing tags list above it', async ({ page, request }) => {
    const input = page.getByPlaceholder('Add a task...');
    await input.click();
    await input.pressSequentially('Call plumber #');

    const listbox = page.getByRole('listbox');
    const options = listbox.getByRole('option');
    await expect(options).toHaveCount(2);
    await expect(options.first()).toHaveText('groceries');
    await expect(options.last()).toHaveText('New tag');

    // Move to "New tag" and open it with Enter (must not submit the task).
    await input.press('ArrowDown');
    await input.press('Enter');
    const nameInput = page.getByLabel('New tag name');
    await expect(nameInput).toBeFocused();

    // Escape cancels back to the task input without creating anything.
    await nameInput.press('Escape');
    await expect(nameInput).toBeHidden();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('Call plumber #');
    // "New tag" stays highlighted, so Enter reopens the field.
    await expect(options.last()).toHaveAttribute('aria-selected', 'true');

    await input.press('Enter');
    await page.getByLabel('New tag name').fill('home');
    await page.getByLabel('New tag name').press('Enter');
    await expect(page.getByRole('button', { name: 'Remove tag home' })).toBeVisible();
    await expect(input).toHaveValue('Call plumber ');

    const headers = { Authorization: `Bearer ${userToken}` };
    const tags: Array<{ name: string }> = await (await request.get('/api/tags', { headers })).json();
    expect(tags.map(t => t.name).sort()).toEqual(['groceries', 'home']);
  });
});
