import { expect, test } from '@playwright/test';
import { AppPage } from './pages/app.page';

test.describe('LiDAR & Posture Page', () => {
  test('says that there are no results and shows no numbers', async ({
    page,
  }) => {
    const app = new AppPage(page);
    const errors = app.collectErrors();
    await app.goto();
    await app.navigateTo('lidar-posture');

    const main = page.getByRole('main');
    await expect(
      main.getByRole('heading', { name: 'No posture results to show' })
    ).toBeVisible();
    await expect(main).not.toContainText(/\d/);
    await expect(main.getByRole('button')).toHaveCount(0);
    expect(errors).toHaveLength(0);
  });
});
