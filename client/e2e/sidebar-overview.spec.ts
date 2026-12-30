import { test, expect } from './fixtures';

// All Tasks and Priority Tasks live in their own collapsible "Overview" sidebar group.
test('Overview group collapses independently of Smart Lists and is remembered', async ({ page }) => {
  await page.goto('/app/today');
  const sidebar = page.locator('aside');
  const overview = sidebar.getByRole('button', { name: 'Overview' });
  const smartLists = sidebar.getByRole('button', { name: 'Smart Lists' });
  const allTasks = sidebar.getByRole('link', { name: /all tasks/i });
  const tomorrow = sidebar.getByRole('link', { name: /tomorrow/i });

  await expect(allTasks).toBeVisible();

  await smartLists.click();
  await expect(tomorrow).toBeHidden();
  await expect(allTasks).toBeVisible();
  await smartLists.click();

  await overview.click();
  await expect(allTasks).toBeHidden();
  await expect(tomorrow).toBeVisible();

  await page.reload();
  await expect(tomorrow).toBeVisible();
  await expect(overview).toBeVisible();
  await expect(allTasks).toBeHidden();

  await overview.click();
  await expect(allTasks).toBeVisible();
});
