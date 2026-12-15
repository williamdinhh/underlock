import { expect, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });

test('first-run puzzle calibration picks a starter and persists across reload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const quiz = page.getByRole('dialog', { name: 'Puzzle Start' });
  await expect(quiz).toBeVisible();
  await expect(quiz.getByRole('heading', { name: 'What sounds fun?' })).toBeVisible();
  await expect(quiz.getByText('Figure out which controls to use and in what order.')).toBeVisible();
  await quiz.getByRole('button', { name: /^Sequence/ }).click();
  await expect(quiz.getByRole('heading', { name: 'How hard should we start?' })).toBeFocused();
  await expect(quiz.getByText('Step 2 of 2')).toBeVisible();
  await expect(quiz.getByRole('button', { name: 'Start puzzle' })).toBeDisabled();
  await quiz.getByRole('button', { name: /^Warm me up/ }).click();
  await quiz.getByRole('button', { name: 'Start puzzle' }).click();
  await expect(quiz).toBeHidden();
  await expect(page.getByRole('heading', { name: 'The Token Bench' })).toBeFocused();
  await expect(page.getByRole('region', { name: 'Objective' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'The Token Bench' })).toBeVisible();
  await expect(quiz).toBeHidden();
  await page.context().clearCookies();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'The Token Bench' })).toBeVisible();
  await expect(quiz).toBeHidden();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Take Puzzle Start again' }).click();
  await expect(quiz.getByRole('heading', { name: 'What sounds fun?' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
});

test('an Expert Balance profile opens a pressure regulator with a visible first experiment', async ({ page }) => {
  await page.goto('/');
  const quiz = page.getByRole('dialog', { name: 'Puzzle Start' });
  await quiz.getByRole('button', { name: /^Balance/ }).click();
  await quiz.getByRole('button', { name: /^Expert challenge/ }).click();
  await quiz.getByRole('button', { name: 'Start puzzle' }).click();
  await expect(quiz).toBeHidden();
  await expect(page.getByRole('heading', { name: 'The Two-Stage Regulator' })).toBeVisible();
  await expect(page.locator('.specimen')).toContainText('expert');
  const popup = page.getByRole('region', { name: 'Interactive puzzle machine' }).locator('.observation');
  const openingMove = popup.getByRole('button', { name: 'Try an opening move' });
  await expect(openingMove).toContainText('Pump pressure');
  await openingMove.click();
  await expect(popup).toContainText('01 MOVE');
});

test('skipping the quiz keeps the default puzzle and does not ask again on reload', async ({ page }) => {
  await page.goto('/');
  const quiz = page.getByRole('dialog', { name: 'Puzzle Start' });
  await quiz.getByRole('button', { name: 'Skip setup' }).click();
  await expect(quiz).toBeHidden();
  await expect(page.getByRole('heading', { name: 'The Token Press' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'The Token Press' })).toBeVisible();
  await expect(quiz).toBeHidden();
});
