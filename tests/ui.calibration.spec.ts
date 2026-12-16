import { expect, test, type Page } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });

const pieces = ['Parallax', 'Astrolabe', 'Nadir', 'Quadrant', 'Zenith', 'Meridian'].map((label, index) => ({ id: `tile${index + 1}`, label }));
const assembly = (id: string, extra: object = {}) => ({ status: 'verified', summary: 'Verified.', steps: [], ...extra, assembly: {
  id, title: 'Designed Just Now', difficulty: 'hard', columns: 3, pieces, clues: ['Meridian is in a row above Parallax.'],
} });

async function goLive(page: Page) {
  // Every workshop command answers with a snapshot, so all of them must report live mode.
  await page.route(/\/api\/(session|state|calibrate|open|reset|hint|action|difficulty|mechanic|prepare|retry)$/, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), mode: 'live' } });
  });
}

/** Answers the five questions. `wrong` lists question numbers (1 to 5) to get wrong. */
async function takeQuiz(page: Page, favourite: string, wrong: number[] = []) {
  const quiz = page.getByRole('dialog', { name: 'Puzzle Start' });
  const right = ['30', 'Only Ana', 'Green', '12', 'Right, Down'];
  const miss = ['28', 'Only Ben', 'Red', '16', 'Down, Right'];
  for (let n = 1; n <= 5; n++) {
    await expect(quiz.getByText(`Question ${n} of 6`)).toBeVisible();
    await quiz.getByRole('button', { name: wrong.includes(n) ? miss[n - 1] : right[n - 1], exact: true }).click();
    await quiz.getByRole('button', { name: 'Next question' }).click();
  }
  await expect(quiz.getByText('Question 6 of 6')).toBeVisible();
  await quiz.getByRole('button', { name: favourite }).click();
  return quiz;
}

test('the mini quiz gives feedback, explains answers and recommends a type and level', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const quiz = page.getByRole('dialog', { name: 'Puzzle Start' });
  await expect(quiz).toBeVisible();
  await expect(quiz.getByText('Question 1 of 6')).toBeVisible();
  await expect(quiz.getByRole('heading', { name: /What comes next\? 2, 6, 12, 20/ })).toBeVisible();
  await expect(quiz.getByRole('group', { name: 'Answers' }).getByRole('button')).toHaveCount(4);
  await expect(quiz.getByRole('button', { name: 'Next question' })).toHaveCount(0);
  await quiz.getByRole('button', { name: '28', exact: true }).click();
  await expect(quiz.getByRole('status')).toContainText('Not quite. The gaps grow by 2');
  await expect(quiz.getByRole('button', { name: '30', exact: true })).toBeDisabled();
  await quiz.getByRole('button', { name: 'Next question' }).click();
  await expect(quiz.getByText('Question 2 of 6')).toBeVisible();
  await expect(quiz.getByRole('heading', { name: /Ana says/ })).toBeFocused();
  await quiz.getByRole('button', { name: 'Only Ana' }).click();
  await expect(quiz.getByRole('status')).toContainText('Right. If Ana were lying');
  await quiz.getByRole('button', { name: 'Next question' }).click();
  for (const [correct, next] of [['Green', 'Next question'], ['12', 'Next question'], ['Right, Down', 'Next question']]) {
    await quiz.getByRole('button', { name: correct, exact: true }).click();
    await expect(quiz.getByRole('status')).toContainText('Right.');
    await quiz.getByRole('button', { name: next }).click();
  }
  await expect(quiz.getByRole('heading', { name: 'Which sounds most fun?' })).toBeVisible();
  await quiz.getByRole('button', { name: 'Work out who is lying' }).click();
  await expect(quiz.getByText('You solved 4 of 5. We’ll start you at Expert with Truth and lies puzzles.')).toBeVisible();
  await expect(quiz.getByText('AI design is off, so this opens a ready-made workshop puzzle.')).toBeVisible();
  await quiz.getByRole('button', { name: 'Change' }).click();
  await quiz.getByLabel('Level').selectOption('master');
  await quiz.getByLabel('Puzzle type').selectOption('logic-board');
  await expect(quiz.getByText('We’ll start you at Master with Logic riddles.')).toBeVisible();
  expect(await page.evaluate(() => document.querySelector('dialog')!.scrollHeight <= document.querySelector('dialog')!.clientHeight + 1)).toBe(true);
  await quiz.getByRole('button', { name: 'Start puzzle' }).click();
  await expect(quiz).toBeHidden();
  await expect(page.getByRole('region', { name: 'Logic riddle' })).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('underlock-puzzle-profile')!));
  expect(saved).toEqual({ mechanic: 'mix', pace: 'master', format: 'logic-board', level: 'master' });
  await page.reload();
  await expect(quiz).toBeHidden();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Take Puzzle Start again' }).click();
  await expect(quiz.getByText('Question 1 of 6')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
});

test('an unfinished quiz and weak answers still produce a sensible profile', async ({ page }) => {
  await page.goto('/');
  const quiz = await takeQuiz(page, 'Slide across ice', [1, 2, 3, 4]);
  await expect(quiz.getByText('You solved 1 of 5. We’ll start you at Hard with Movement puzzles.')).toBeVisible();
});

test('a profile saved before the quiz still opens its matching machine', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('underlock-puzzle-profile', JSON.stringify({ mechanic: 'balance', pace: 'master' })));
  await page.goto('/');
  await expect(page.getByRole('dialog', { name: 'Puzzle Start' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'The Two-Stage Regulator' })).toBeVisible();
  await expect(page.locator('.specimen')).toContainText('expert');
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

test('live Start puzzle asks the AI designer for the recommended type at the chosen level', async ({ page }) => {
  await goLive(page);
  const asked: { url: string; body: unknown }[] = [];
  await page.route('**/api/assembly-board', async route => {
    asked.push({ url: route.request().url(), body: route.request().postDataJSON() });
    await new Promise(resolve => setTimeout(resolve, 600));
    await route.fulfill({ json: assembly('designed-now') });
  });
  await page.goto('/');
  const quiz = await takeQuiz(page, 'Place tiles on a grid', [1]);
  await expect(quiz.getByText('You solved 4 of 5. We’ll start you at Expert with Assembly puzzles.')).toBeVisible();
  await expect(quiz.getByText('An AI designs your puzzle when you press Start puzzle. This takes a few moments.')).toBeVisible();
  await quiz.getByRole('button', { name: 'Start puzzle' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'The AI is designing your puzzle…' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Assembly puzzle' })).toBeVisible();
  expect(asked).toHaveLength(1);
  expect(asked[0].body).toEqual({ difficulty: 'expert' });
});

test('live Start puzzle for the 3D machine designs a machine through the challenge endpoint', async ({ page }) => {
  await goLive(page);
  let asked: unknown;
  await page.route('**/api/challenge', route => {
    asked = route.request().postDataJSON();
    return route.fulfill({ json: { status: 'verified', summary: 'No machine.', steps: [] } });
  });
  await page.goto('/');
  const quiz = await takeQuiz(page, 'Experiment with a machine');
  await expect(quiz.getByText('You solved 5 of 5.')).toBeVisible();
  await quiz.getByRole('button', { name: 'Start puzzle' }).click();
  await expect(quiz).toBeHidden();
  await expect.poll(() => asked).toMatchObject({ mode: 'idea' });
  await expect(page.getByRole('alert').filter({ hasText: 'No machine' })).toBeVisible();
});

test('live page load makes no AI request until the player asks for a puzzle', async ({ page }) => {
  await goLive(page);
  await page.addInitScript(() => localStorage.setItem('underlock-puzzle-profile', JSON.stringify({ mechanic: 'mix', pace: 'master', format: 'code-board', level: 'expert' })));
  const asked: string[] = [];
  await page.route(/\/api\/(next-generated|surprise|logic-board|liars-board|code-board|assembly-board|linked-board|escape-board|drift-board|challenge)$/, async route => {
    asked.push(route.request().url());
    await route.fulfill({ json: assembly(`asked-${asked.length}`) });
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Seat amber token' })).toBeVisible();
  await page.waitForTimeout(1500);
  expect(asked).toHaveLength(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Seat amber token' })).toBeVisible();
  await page.waitForTimeout(500);
  expect(asked).toHaveLength(0);
  await page.getByRole('button', { name: 'New puzzle' }).click();
  await expect(page.getByRole('region', { name: 'Assembly puzzle' })).toBeVisible();
  expect(asked).toHaveLength(1);
});

test('pressing Play this swaps the recommendation for one generating pane with a single Cancel', async ({ page }) => {
  await goLive(page);
  await page.addInitScript(() => localStorage.setItem('underlock-puzzle-profile', '"skip"'));
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/api\/(next-generated|surprise|logic-board|liars-board|code-board|assembly-board|linked-board|escape-board|drift-board|challenge)$/, async route => {
    await gate;
    await route.fulfill({ json: assembly('slow-1') });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Create a puzzle', exact: true }).click();
  await page.getByRole('button', { name: 'Play this' }).click();
  const pane = page.getByRole('region', { name: 'Generating your puzzle' });
  await expect(pane).toBeVisible();
  await expect(pane.getByRole('status')).toContainText('The AI is designing your puzzle');
  await expect(page.getByRole('button', { name: 'Play this' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cancel generation' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
  release();
  await expect(page.getByRole('region', { name: 'Assembly puzzle' })).toBeVisible();
});

test('live New puzzle always asks the AI designer and only falls back to the labelled bank when generation fails', async ({ page }) => {
  test.setTimeout(60_000);
  await goLive(page);
  await page.addInitScript(() => localStorage.setItem('underlock-puzzle-profile', '"skip"'));
  const posts: { fallback: boolean }[] = [];
  const opened: string[] = [];
  let failing = false;
  await page.route('**/api/open', route => { opened.push(route.request().url()); return route.continue(); });
  await page.route('**/api/next-generated', route => {
    const body = route.request().postDataJSON() as { fallback?: boolean };
    posts.push({ fallback: body.fallback === true });
    if (body.fallback) return route.fulfill({ json: assembly('bank-one', { source: 'bank', provenance: 'workshop-bank', verifiedBy: ['engine'] }) });
    if (failing) return route.fulfill({ status: 500, json: { error: 'The designer is busy.' } });
    return route.fulfill({ json: assembly(`designed-${posts.length}`, { provenance: 'ai-designed', verifiedBy: ['engine','blind-solver'] }) });
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Seat amber token' })).toBeVisible();
  const before = posts.length;
  expect(before).toBe(0);
  await page.getByRole('button', { name: 'New puzzle' }).click();
  await expect.poll(() => posts.length).toBe(before + 1);
  expect(posts.at(-1)).toEqual({ fallback: false });
  await expect(page.getByText('Opened a puzzle from the workshop bank.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New puzzle' })).toBeEnabled();
  failing = true;
  await page.getByRole('button', { name: 'New puzzle' }).click();
  await expect(page.getByText('Opened a puzzle from the workshop bank.')).toBeVisible({ timeout: 40_000 });
  expect(posts.filter(post => !post.fallback).length).toBeGreaterThanOrEqual(before + 2);
  expect(posts.filter(post => post.fallback)).toHaveLength(1);
  expect(opened).toHaveLength(0);
});

test('offline Start puzzle says it opens a ready-made puzzle and the starter is labelled', async ({ page }) => {
  await page.goto('/');
  const quiz = await takeQuiz(page, 'Experiment with a machine');
  await expect(quiz.getByText('AI design is off, so this opens a ready-made workshop puzzle.')).toBeVisible();
  await quiz.getByRole('button', { name: 'Start puzzle' }).click();
  await expect(page.getByText('Workshop starter')).toBeVisible();
});

test('the origin line is honest for starter, AI-designed and code-generated puzzles', async ({ page }) => {
  await goLive(page);
  await page.addInitScript(() => localStorage.setItem('underlock-puzzle-profile', '"skip"'));
  const made = [
    { provenance: 'ai-designed', verifiedBy: ['engine', 'blind-solver'], repaired: true },
    { provenance: 'code-generated', verifiedBy: ['engine', 'tool-assisted-solver'] },
  ];
  let n = 0;
  await page.route('**/api/next-generated', route => route.fulfill({ json: assembly(`origin-${n}`, made[n++ % made.length]) }));
  await page.goto('/');
  await expect(page.getByText('Workshop starter')).toBeVisible();
  await expect(page.getByText('Agent verified')).toHaveCount(0);
  await page.getByRole('button', { name: 'New puzzle' }).click();
  await expect(page.getByText('Designed by AI · checked by code and an AI solver · clues repaired by code')).toBeVisible();
  await expect(page.getByRole('button', { name: 'New puzzle' })).toBeEnabled();
  await page.getByRole('button', { name: 'New puzzle' }).click();
  await expect(page.getByText('Built by code · checked by code and an AI solver using tools')).toBeVisible();
  await expect(page.getByText('Designed by AI')).toHaveCount(0);
});
