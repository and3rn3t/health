import { expect, test } from '@playwright/test';
import { AppPage } from './pages/app.page';

test.describe('Fall Risk Page', () => {
  test.beforeEach(async ({ page }) => {
    const app = new AppPage(page);
    await app.goto();
    await app.navigateTo('fall-risk');
    await expect(
      page.getByRole('heading', { name: 'Fall Risk', level: 1 })
    ).toBeVisible();
  });

  test('says that nothing is monitored', async ({ page }) => {
    await expect(
      page.getByRole('heading', {
        name: 'VitalSense is not watching for falls',
      })
    ).toBeVisible();
  });

  test('does not claim monitoring or alerts', async ({ page }) => {
    await expect(page.getByText(/24\/7 monitoring/i)).toHaveCount(0);
    await expect(page.getByText(/emergency alerts/i)).toHaveCount(0);
  });

  test('has no buttons that do nothing', async ({ page }) => {
    await expect(page.getByRole('main').getByRole('button')).toHaveCount(0);
  });
});
