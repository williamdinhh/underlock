import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import type { Snapshot } from '../shared/public.ts';
import type { PuzzleSpec } from '../server/schema.ts';
import { puzzleBank } from '../server/puzzle-bank.ts';

const nextPanel = (page: Page) => page.getByRole('button', { name: /^(New puzzle|Browse bank)$/ });
const rail = (page: Page) => page.getByRole('region', { name: 'Next puzzle status' });
const notes = (page: Page) => page.getByRole('region', { name: 'Field notes' });
const moves = (page: Page) => page.locator('.move-count');
const bankTitle = new RegExp(`^(?:${puzzleBank.map(item => item.title).join('|')})$`);
const pressControls = ['Seat amber token', 'Seat cobalt token', 'Engage press', 'Seat cobalt token', 'Engage press'];

function shortestBankSolution(spec: PuzzleSpec): string[] {
  const byId = new Map(spec.nodes.map(node => [node.id, node]));
  const queue: { node: string; actions: string[] }[] = [{ node: spec.initial, actions: [] }];
  const seen = new Set([spec.initial]);
  while (queue.length) {
    const current = queue.shift()!;
    const node = byId.get(current.node)!;
    if (node.solved) return current.actions;
    for (const [action, destination] of Object.entries(node.moves ?? {})) {
      if (seen.has(destination)) continue;
      seen.add(destination);
      queue.push({ node: destination, actions: [...current.actions, action] });
    }
  }
  throw new Error(`Bank puzzle ${spec.title} has no solution.`);
}

async function playSelectedBankPuzzle(page: Page) {
  const title = await page.locator('h1').innerText();
  const spec = puzzleBank.find(candidate => candidate.title === title);
  expect(spec, `selected bank puzzle ${title}`).toBeDefined();
  for (const id of shortestBankSolution(spec!)) {
    const action = spec!.actions.find(candidate => candidate.id === id);
    expect(action, `action ${id} exists in ${title}`).toBeDefined();
    await page.getByRole('region', { name: 'Controls' }).getByRole('button')
      .filter({ has: page.getByText(action!.label, { exact: true }) }).click();
  }
}

const openJournal = (page: Page) => page.getByRole('button', { name: 'Journal' }).click();
const closePanel = (page: Page) => page.getByRole('button', { name: 'Close panel' }).click();

async function expectNotes(page: Page, count: number, text?: string) {
  await openJournal(page);
  await expect(notes(page).getByRole('listitem')).toHaveCount(count);
  if (text) await expect(notes(page)).toContainText(text);
  await closePanel(page);
}

const warmPalette = {
  cream: [0.962, 0.014, 85],
  oat: [0.924, 0.026, 85],
  ink: [0.319, 0.019, 50],
  muted: [0.500, 0.022, 52],
  blue: [0.523, 0.058, 248],
  deep: [0.451, 0.051, 249],
  mist: [0.900, 0.020, 241],
  gold: [0.821, 0.113, 83],
};

test('the warm OKLCH palette meets contrast for the specified text and structural pairs', async ({ page }) => {
  await page.goto('/');
  const checks = await page.evaluate(names => {
    const style = getComputedStyle(document.documentElement);
    const sampler = document.createElement('canvas');
    sampler.width = sampler.height = 1;
    const context = sampler.getContext('2d')!;
    const linear = (channel: number) => {
      const srgb = channel / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    };
    return names.map(name => {
      const color = style.getPropertyValue('--' + name).trim();
      const components = color.match(/^oklch\(([^/]+)\)$/)?.[1].trim().split(/\s+/).map(parseFloat);
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, linear);
      return { name, components, luminance: 0.2126 * r + 0.7152 * g + 0.0722 * b };
    });
  }, Object.keys(warmPalette) as (keyof typeof warmPalette)[]);
  const luminance = new Map(checks.map(check => [check.name, check.luminance]));
  for (const { name, components } of checks) {
    expect(components, `--${name} is the specified opaque OKLCH value`).toEqual(warmPalette[name]);
  }
  const expectContrast = (first: keyof typeof warmPalette, second: keyof typeof warmPalette, minimum: number) => {
    const a = luminance.get(first)!;
    const b = luminance.get(second)!;
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), `${first} on ${second}`).toBeGreaterThanOrEqual(minimum);
  };
  for (const background of ['cream', 'oat'] as const) {
    expectContrast('ink', background, 4.5);
    expectContrast('muted', background, 4.5);
  }
  for (const background of ['blue', 'deep'] as const) expectContrast('cream', background, 4.5);
  for (const background of ['mist', 'gold'] as const) expectContrast('ink', background, 4.5);
  for (const background of ['cream', 'oat', 'mist'] as const) expectContrast('blue', background, 3);
});

test('small-phone controls have 44px targets and visible keyboard focus with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'The Token Press' })).toBeVisible();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const name of ['Browse bank', 'Journal', 'Settings', 'Fullscreen', 'Reset', 'Hint', ...new Set(pressControls)]) {
      const button = page.getByRole('button', { name, exact: !pressControls.includes(name) });
      const box = await button.boundingBox();
      expect(box?.width, name).toBeGreaterThanOrEqual(44);
      expect(box?.height, name).toBeGreaterThanOrEqual(44);
    }
    await nextPanel(page).click();
    const disclosure = await rail(page).locator('summary').boundingBox();
    expect(disclosure?.width).toBeGreaterThanOrEqual(44);
    expect(disclosure?.height).toBeGreaterThanOrEqual(44);
    await nextPanel(page).click();
  }
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'The Token Press' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to puzzle' })).toBeFocused();
  await page.keyboard.press('Tab');
  const journal = page.getByRole('button', { name: 'Journal' });
  await expect(journal).toBeFocused();
  const style = await journal.evaluate(button => {
    const { outlineStyle, outlineWidth, transitionDuration } = getComputedStyle(button);
    return { focusVisible: button.matches(':focus-visible'), outlineStyle, outlineWidth, transitionDuration };
  });
  expect(style.focusVisible).toBe(true);
  expect(style.outlineStyle).not.toBe('none');
  expect(parseFloat(style.outlineWidth)).toBeGreaterThanOrEqual(2);
  const toMilliseconds = (duration: string) => parseFloat(duration) * (duration.endsWith('ms') ? 1 : 1000);
  expect(Math.max(...style.transitionDuration.split(',').map(toMilliseconds))).toBeLessThan(10);
});

test('the intro and play instructions stay styled and readable without JavaScript', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false, viewport: { width: 320, height: 700 } });
  try {
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Underlock', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'How to play', exact: true })).toBeVisible();
    await expect(page.getByRole('main')).toContainText(/JavaScript/);
    const presentation = await page.evaluate(() => {
      const root = document.documentElement;
      return {
        width: root.scrollWidth,
        cream: getComputedStyle(root).getPropertyValue('--cream').trim(),
        lineHeight: parseFloat(getComputedStyle(document.querySelector('main p')!).lineHeight),
      };
    });
    expect(presentation.width).toBe(320);
    expect(presentation.cream).toMatch(/^oklch\(/);
    expect(presentation.lineHeight).toBeGreaterThanOrEqual(24);
  } finally { await context.close(); }
});

test('an offline workshop starts with a ready bank puzzle and no generation wait', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'The Token Press' })).toBeVisible();
  await nextPanel(page).click();
  await expect(rail(page).getByText('Bank ready')).toBeVisible();
  await expect(rail(page).getByRole('button', { name: 'Open ready puzzle' })).toBeVisible();
  await expect(rail(page)).toContainText(/Puzzle ready|Verified \+ blind tested/);
  await expect(rail(page)).not.toContainText('In progress');
});

test('real mouse geometry and DOM controls share authoritative actions, then play a second machine', async ({ page }, info) => {
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') pageErrors.push(message.text()); });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'The Token Press' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Objective' })).toContainText('Use the two tokens');
  await expect(page.getByText('Library mode')).toBeVisible();
  await expect(page.locator('canvas.bench-canvas')).toBeVisible();
  const positioned = page.locator('[data-pick-anchor="amber"]');
  await expect(positioned).toHaveAttribute('style', /top:/);
  await page.screenshot({ path: info.outputPath('underlock-desktop.png'), animations: 'disabled' });
  const point = await positioned.boundingBox();
  expect(point).not.toBeNull();
  await page.mouse.click(point!.x + 1, point!.y + 1);
  await expect(moves(page)).toHaveText(/01 move/);
  await expectNotes(page, 1);
  await expect(page.locator('.observation')).toContainText('Amber held in the receiver.');
  await page.screenshot({ path: info.outputPath('first-observation.png'), animations: 'disabled' });

  // Native keyboard activation exercises the identical endpoint.
  const cobalt = page.getByRole('button', { name: 'Seat cobalt token' });
  await cobalt.focus();
  await page.keyboard.press('Enter');
  await expect(moves(page)).toHaveText(/02 moves/);
  await expect(cobalt).toBeFocused();
  await page.getByRole('button', { name: 'Engage press' }).click();
  await expect(page.locator('.observation')).toContainText('The gate stayed locked.');
  await expectNotes(page, 3);
  await cobalt.click();
  await expect(page.locator('.observation')).toContainText('Cobalt held on its own this time.');
  await page.getByRole('button', { name: 'Engage press' }).click();
  await expect(page.locator('.observation')).toContainText('Puzzle solved');
  await expect(page.getByRole('region', { name: 'Puzzle complete!' })).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss completion' }).click();
  await expectNotes(page, 5);

  // Browser reload should preserve the existing cookie-owned machine.
  await page.reload();
  await expect(page.locator('.observation')).toContainText('Puzzle solved');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(moves(page)).toHaveText(/00 moves/);
  await page.getByRole('button', { name: 'Hint' }).click();
  await expectNotes(page, 1, 'Hint');
  await nextPanel(page).click();
  await rail(page).getByRole('button', { name: 'Open ready puzzle' }).click();
  const selected = page.getByRole('heading', { name: bankTitle });
  await expect(selected).toBeFocused();
  await expect(page.locator('canvas.bench-canvas')).toBeVisible();
  await page.screenshot({ path: info.outputPath('underlock-bank.png'), animations: 'disabled' });
  await playSelectedBankPuzzle(page);
  await expect(page.getByRole('region', { name: 'Puzzle complete!' })).toBeVisible();
  await expect(page.locator('.observation')).toContainText('Puzzle solved');
  expect(pageErrors).toEqual([]);
});

test('390px mobile has no horizontal overflow and accepts a tap on a real part', async ({ browser, baseURL, storageState }, info) => {
  const context = await browser.newContext({ baseURL, storageState, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  try {
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'The Token Press' })).toBeVisible();
    const positioned = page.locator('[data-pick-anchor="cobalt"]');
    await expect(positioned).toHaveAttribute('style', /top:/);
    await page.screenshot({ path: info.outputPath('underlock-mobile.png'), animations: 'disabled' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    const point = (await positioned.boundingBox())!;
    await page.touchscreen.tap(point.x + 1, point.y + 1);
    await expect(moves(page)).toHaveText(/01 move/);
    await expect(page.locator('.observation')).toContainText('Cobalt slipped through');
    const button = page.getByRole('button', { name: 'Engage press' });
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  } finally { await context.close(); }
});

test('the on-board opening action gives visible feedback beside the objective', async ({ page }) => {
  await page.goto('/');
  const objective = page.getByRole('region', { name: 'Objective' });
  const board = page.getByRole('region', { name: 'Interactive puzzle machine' });
  const popup = board.locator('.stage-view .observation');
  await expect(objective).toBeInViewport();
  await expect(objective).toContainText('open the output gate');
  await expect(popup).toContainText('First experiment');
  await popup.getByRole('button', { name: 'Try an opening move' }).click();
  await expect(popup).toContainText('Amber held in the receiver.');
  await expect(popup).toContainText('01 move');
  await page.getByRole('button', { name: 'Seat cobalt token' }).click();
  await expect(popup).toContainText('Cobalt caught against the seated token.');
  await expect(popup.getByRole('list', { name: 'Changed parts' })).toContainText('Receiver');

  const bench = board.locator('.bench');
  await expect(bench.locator('[data-pick-anchor="cobalt"]')).toHaveAttribute('style', /top:/);
  for (const width of [1440, 960, 561, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
    const feedback = (await popup.boundingBox())!;
    const machine = (await bench.boundingBox())!;
    expect(machine.y - feedback.y - feedback.height, `feedback clearance at ${width}px`).toBeGreaterThanOrEqual(23.5);
    expect(Math.abs(machine.x - feedback.x), `feedback and stage alignment at ${width}px`).toBeLessThan(1);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
  }
});

test('the animated practice bench explains failure, hints, success and reset independently', async ({ page }) => {
  await page.goto('/');
  await page.getByText('How to play', { exact: true }).click();
  const practice = page.getByRole('region', { name: 'Practice puzzle' });
  const observation = practice.getByRole('status');
  await expect(practice.getByText('Practice goal')).toBeVisible();
  await expect(practice.locator('canvas')).toBeVisible();
  await practice.getByRole('button', { name: 'Send the shuttle' }).click();
  await expect(observation).toContainText('The shuttle hit a stop.');
  await expect(observation.locator('p')).toHaveCSS('animation-name', 'response-enter');
  await practice.getByRole('button', { name: 'Practice hint' }).click();
  await expect(observation).toContainText('Set the lever first');
  await practice.getByRole('button', { name: 'Set the route' }).click();
  await expect(observation).toContainText('The lever clicked into place.');
  await practice.getByRole('button', { name: 'Practice journal' }).click();
  const journal = practice.getByRole('region', { name: 'Practice journal' });
  await expect(journal).toContainText('Route set · Gate closed');
  await expect(journal.getByRole('listitem')).toHaveCount(3);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await practice.getByRole('button', { name: 'Send the shuttle' }).click();
  await expect(observation).toContainText('Practice complete');
  await expect(observation.locator('p')).toHaveCSS('animation-name', 'none');
  await expect(journal).toContainText('Route set · Gate open');
  await expect(practice).toContainText('solving prepares another puzzle');
  await practice.getByRole('button', { name: 'Reset practice' }).click();
  await expect(observation).toContainText('The gate is closed.');
  await expect(journal.getByRole('listitem')).toHaveCount(0);
  await expect(moves(page)).toHaveText(/00 moves/);
});

test('without WebGL, every seed action is still playable and the part state is textual', async ({ page }) => {
  await page.addInitScript(() => {
    const native = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      if (type === 'webgl2') return null;
      return Reflect.apply(native, this, [type, ...args]);
    } as typeof native;
  });
  await page.goto('/');
  await expect(page.getByText('3D view unavailable', { exact: false })).toBeVisible();
  const parts = page.getByRole('list', { name: 'Part states' });
  await openJournal(page);
  await expect(parts.getByText('Closed')).toBeVisible();
  await closePanel(page);
  for (const [index, control] of pressControls.entries()) {
    await page.getByRole('button', { name: control }).press('Enter');
    await expect(moves(page)).toContainText(`0${index + 1}`);
  }
  await expect(page.getByRole('region', { name: 'Puzzle complete!' })).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss completion' }).click();
  await openJournal(page);
  await expect(parts.getByText('Open', { exact: true })).toBeVisible();
  await expect(page.locator('.observation')).toContainText('Puzzle solved');
});

test('a failed 3D bundle preserves native controls and part signals', async ({ page }) => {
  await page.route(/\/assets\/bench-[\w-]+\.js$/, route => route.abort());
  await page.goto('/');
  await expect(page.getByText('3D view unavailable', { exact: false })).toBeVisible();
  const parts = page.getByRole('list', { name: 'Part states' });
  await openJournal(page);
  await expect(parts.getByText('Closed')).toBeVisible();
  await closePanel(page);
  for (const [index, control] of pressControls.entries()) {
    await page.getByRole('button', { name: control }).press('Enter');
    await expect(moves(page)).toContainText(`0${index + 1}`);
  }
  await expect(page.getByRole('region', { name: 'Puzzle complete!' })).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss completion' }).click();
  await openJournal(page);
  await expect(parts.getByText('Open', { exact: true })).toBeVisible();
  await expect(page.locator('.observation')).toContainText('Puzzle solved');
});

test('live next puzzle keeps the current game during generation, retries failures, and opens a verified board', async ({ page }) => {
  await page.route(/\/api\/(session|state|action)$/, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), mode: 'live' } });
  });
  let attempts = 0;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const requests: unknown[] = [];
  await page.route('**/api/next-generated', async route => {
    requests.push(route.request().postDataJSON());
    if (++attempts === 1) {
      await pending;
      await route.fulfill({ status: 409, json: { error: 'The generation request was interrupted.' } });
    } else {
      await route.fulfill({ json: {
        status: 'verified', summary: 'Blind solver verified this board.', steps: [],
        board: { id: 'next-board', title: 'The Next Vault', difficulty: 'expert', clues: [{ digits: '93172', inPlace: 0, present: 3 }] },
      } });
    }
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Seat amber token' }).click();
  await nextPanel(page).click();
  await expect(page.getByRole('heading', { name: 'The Token Press' })).toBeVisible();
  await expect(moves(page)).toHaveText(/01 move/);
  await expect(page.getByRole('status').filter({ hasText: /AI is designing your puzzle/i })).toBeAttached();
  release();
  await expect(page.getByRole('status').filter({ hasText: 'Attempt 2' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'The Token Press' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Challenge board' }).getByRole('heading', { name: 'The Next Vault' })).toBeVisible({timeout:12_000});
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual({ difficulty: expect.any(String) });
  expect(requests[1]).toEqual(requests[0]);
  await expect(page.getByRole('dialog', { name: /Next puzzle/ })).toHaveCount(0);
});

test('persistent generation errors open a real checked bank puzzle in the same workspace',async ({page})=>{
  await page.route(/\/api\/(session|state|action|open)$/,async route=>{
    const response = await route.fetch();
    await route.fulfill({response,json:{...await response.json(),mode:'live'}});
  });
  let attempts = 0;
  let fallbacks = 0;
  await page.route('**/api/next-generated',route=>{
    if (route.request().postDataJSON().fallback) {
      fallbacks++;
      return route.continue();
    }
    attempts++;
    return route.fulfill({status:503,json:{error:'Gateway unavailable.'}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Seat amber token'}).click();
  await nextPanel(page).click();
  await expect(moves(page)).toHaveText(/01 move/);
  await expect(page.getByText('Opened a puzzle from the workshop bank.')).toBeVisible({timeout:20_000});
  await expect(page.getByRole('heading',{name:'The Token Press'})).toHaveCount(0);
  await expect(moves(page)).toHaveText(/00 moves/);
  await expect(page.getByLabel('Verified and blind playtested')).toHaveCount(0);
  expect(attempts).toBe(3);
  expect(fallbacks).toBe(1);
});

test('a stale generation session reconnects and resumes the same New puzzle request',async ({page})=>{
  let sessions = 0;
  const requests:unknown[] = [];
  await page.route(/\/api\/(session|state)$/,async route=>{
    if (route.request().url().endsWith('/session')) sessions++;
    const response = await route.fetch();
    await route.fulfill({response,json:{...await response.json(),mode:'live'}});
  });
  await page.route('**/api/next-generated',route=>{
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) return route.fulfill({status:401,json:{error:'Open a workshop session first.'}});
    return route.fulfill({json:{status:'verified',summary:'Blind solver verified this board.',steps:[],
      board:{id:'reconnected-board',title:'Recovered Vault',difficulty:'expert',clues:[{digits:'93172',inPlace:0,present:3}]}}});
  });
  await page.goto('/');
  await nextPanel(page).click();
  await expect(page.getByRole('heading',{name:'Recovered Vault'})).toBeVisible();
  expect(sessions).toBe(2);
  expect(requests).toEqual([{difficulty:'adaptive'},{difficulty:'adaptive'}]);
});

test('changing creation mode discards a late next-puzzle result', async ({ page }) => {
  await page.route(/\/api\/(session|state)$/, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), mode: 'live' } });
  });
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let requested = false;
  await page.route('**/api/next-generated', async route => {
    requested = true;
    await pending;
    await route.fulfill({ json: {
      status: 'verified', summary: 'Late board.', steps: [],
      board: { id: 'late-board', title: 'Stale Vault', difficulty: 'expert', clues: [{ digits: '93172', inPlace: 0, present: 3 }] },
    } }).catch(() => {});
  });
  await page.goto('/');
  await nextPanel(page).click();
  await expect.poll(() => requested).toBe(true);
  await page.getByRole('button', { name: 'Create a puzzle', exact: true }).click();
  await page.getByRole('region', { name: 'Challenge board' }).getByText('Bring your own', { exact: true }).click();
  await page.getByRole('region', { name: 'Challenge board' }).getByRole('button', { name: 'Brain teaser', exact: true }).click();
  release();
  await expect(page.getByLabel('Your candidate')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Stale Vault' })).toHaveCount(0);
});

test('a rejected draft retries automatically without replacing the active puzzle',async ({page})=>{
  await page.route(/\/api\/(session|state)$/,async route=>{
    const response = await route.fetch();
    await route.fulfill({response,json:{...await response.json(),mode:'live'}});
  });
  let attempts = 0;
  await page.route('**/api/next-generated',route=>{
    attempts++;
    return route.fulfill({json:attempts===1 ? {status:'unsolved',summary:'Draft rejected.',steps:[]} : {
      status:'verified',summary:'Blind solver verified this board.',steps:[],
      board:{id:'retry-board',title:'Retry Vault',difficulty:'expert',clues:[{digits:'93172',inPlace:0,present:3}]},
    }});
  });
  await page.goto('/');
  await nextPanel(page).click();
  await expect(page.getByRole('status').filter({hasText:'Attempt 2'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'The Token Press'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Retry Vault'})).toBeVisible({timeout:10_000});
  expect(attempts).toBe(2);
});

test('completion is inline and dismissible while the solved puzzle stays visible', async ({ page }) => {
  await page.goto('/');
  for (const name of pressControls) await page.getByRole('button', { name }).click();
  const completion = page.getByRole('region', { name: 'Puzzle complete!' });
  await expect(completion).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Puzzle complete!' })).toHaveCount(0);
  await completion.getByRole('button', { name: 'Dismiss completion' }).click();
  await expect(completion).toHaveCount(0);
  await expect(page.locator('.observation')).toContainText('Puzzle solved');
  await expect(page.getByRole('heading', { name: 'The Token Press' })).toBeVisible();
  await nextPanel(page).click();
  await expect(rail(page).getByRole('button', { name: 'Open ready puzzle' })).toBeVisible();
  await rail(page).getByRole('button', { name: 'Open ready puzzle' }).click();
  await expect(page.getByRole('heading', { name: bankTitle })).toBeVisible();
});

test('the app server does not serve nonpublic root artifacts', async ({ request }) => {
  const path = `underlock-probe-${randomUUID()}.html`;
  const marker = 'This is a harmless nonpublic test document.';
  await writeFile(path, marker, { flag: 'wx' });
  try {
    const reply = await request.get('/' + path);
    expect(reply.status()).toBe(404);
    expect(await reply.text()).not.toContain(marker);
  } finally {
    await unlink(path);
  }
});

for (const form of ['desktop', 'mobile', 'no WebGL']) {
  test(`a passive gate's exact signal is visible on ${form} even when its open state and messages match`, async ({ page }) => {
    if (form === 'mobile') await page.setViewportSize({ width: 390, height: 844 });
    if (form === 'no WebGL') await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(this: HTMLCanvasElement, type: string, ...args: unknown[]) {
        return type === 'webgl2' ? null : Reflect.apply(original, this, [type, ...args]);
      } as typeof original;
    });
    for (const [path, level] of [['session', 1], ['action', 2]] as const) {
      await page.route(`**/api/${path}`, async route => {
        const response = await route.fetch();
        const snapshot = await response.json() as Snapshot;
        const observation = snapshot.game.observation;
        observation.message = 'The output gate is open.';
        observation.signals.output = level;
        await route.fulfill({ response, json: snapshot });
      });
    }
    await page.goto('/');
    const gate = page.getByRole('list', { name: 'Part states' }).getByRole('listitem').filter({ hasText: 'Output gate' });
    await openJournal(page);
    await expect(gate.getByText('Open', { exact: true })).toBeVisible();
    await expect(gate.getByText('1', { exact: true })).toBeVisible();
    await closePanel(page);
    await page.getByRole('button', { name: 'Seat amber token' }).click();
    await openJournal(page);
    await expect(gate.getByText('2', { exact: true })).toBeVisible();
    await expect(gate.getByText('Open', { exact: true })).toBeVisible();
    await expect(page.locator('.observation')).toContainText('The output gate is open.');
  });
}
