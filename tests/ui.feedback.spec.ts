import { expect, test } from '@playwright/test';

test('completion celebrates a real solve and keeps feedback visible with reduced motion', async ({ page }) => {
  await page.goto('/');
  for (const name of ['Seat amber token','Seat cobalt token','Engage press','Seat cobalt token','Engage press']) {
    await page.getByRole('button', { name }).click();
  }
  const done = page.getByRole('region', {name:'Puzzle complete!'});
  await expect(done).toBeVisible();
  const mark = done.locator('.completion-mark');
  await expect(mark.locator('.completion-check')).toHaveCSS('animation-name','check-draw');
  await expect(mark.locator('.completion-particle')).toHaveCount(14);
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(mark.locator('.completion-particle').first()).toBeHidden();
  await expect(mark.locator('.completion-check')).toHaveCSS('animation-name','none');
  await expect(done.getByRole('heading', {name:'Puzzle complete!'})).toBeVisible();
});

test('fullscreen keeps the tools reachable and sound is opt-in', async ({ page }) => {
  await page.addInitScript(() => {
    const nativeStart = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...args) {
      const root = document.documentElement;
      root.dataset.soundCues = String(Number(root.dataset.soundCues ?? 0) + 1);
      nativeStart.apply(this, args);
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Fullscreen', exact: true }).click();
  await expect(page.locator('.game-shell')).toHaveClass(/immersive/);
  await expect(page.getByRole('button', { name: 'Hint' })).toBeVisible();
  await page.getByRole('button', { name: 'Exit fullscreen' }).click();
  await expect(page.locator('.game-shell')).not.toHaveClass(/immersive/);
  await page.getByRole('button', { name: 'Seat amber token' }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-sound-cues', /\d/);
  await page.getByRole('button', { name: 'Settings' }).click();
  const sound = page.getByRole('checkbox', { name: 'Sound effects' });
  await expect(sound).not.toBeChecked();
  await sound.check();
  await page.getByRole('button', { name: 'Close panel' }).click();
  await page.getByRole('button', { name: 'Seat cobalt token' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-sound-cues', /^[1-9]\d*$/);
  await page.reload();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('checkbox', { name: 'Sound effects' })).toBeChecked();
});
