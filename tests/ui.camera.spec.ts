import { expect, test } from '@playwright/test';

test('switching to first person keeps the same playable workbench', async ({ page }) => {
  await page.goto('/');
  const bench = page.locator('.bench');
  const anchor = bench.locator('[data-pick-anchor="amber"]');
  await expect(bench).toHaveAttribute('data-view', 'tabletop');
  await expect(anchor).toHaveAttribute('style', /top:/);
  const tabletop = await anchor.getAttribute('style');
  const canvas = await bench.locator('canvas').elementHandle();

  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await settings.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Camera view').selectOption('first-person');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(settings).toBeFocused();
  await expect(bench).toHaveAttribute('data-view', 'first-person');
  await expect.poll(() => anchor.getAttribute('style')).not.toBe(tabletop);
  expect(await canvas?.evaluate(node => node.isConnected)).toBe(true);

  const point = (await anchor.boundingBox())!;
  await page.mouse.click(point.x + point.width / 2, point.y + point.height / 2);
  await expect(page.locator('.observation')).toContainText('Amber held in the receiver.');

  await settings.click();
  await dialog.getByLabel('Camera view').selectOption('tabletop');
  await page.keyboard.press('Escape');
  await expect(bench).toHaveAttribute('data-view', 'tabletop');
  await expect(page.locator('.observation')).toContainText('Amber held in the receiver.');
});

test('inspecting separates the 3D parts without remounting them or changing play', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const bench = page.locator('.bench');
  const anchor = bench.locator('[data-pick-anchor="amber"]');
  await expect(anchor).toHaveAttribute('style', /top:/);
  const initial = await anchor.getAttribute('style');
  const canvas = await bench.locator('canvas').elementHandle();
  const inspect = page.getByRole('button', {name:'Inspect parts'});

  await inspect.click();
  await expect(inspect).toHaveAttribute('aria-pressed','true');
  await expect(bench).toHaveAttribute('data-expanded','true');
  await expect.poll(() => anchor.getAttribute('style')).not.toBe(initial);
  expect(await canvas?.evaluate(node => node.isConnected)).toBe(true);
  const point = (await anchor.boundingBox())!;
  await page.mouse.click(point.x + point.width / 2, point.y + point.height / 2);
  await expect(page.locator('.observation')).toContainText('Amber held in the receiver.');

  await inspect.click();
  await expect(inspect).toHaveAttribute('aria-pressed','false');
  await expect.poll(() => anchor.getAttribute('style')).toBe(initial);
  await expect(page.locator('.move-count')).toHaveText(/01 MOVE/);
});
