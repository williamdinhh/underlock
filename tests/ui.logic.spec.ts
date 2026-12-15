import {expect,test} from '@playwright/test';
import {logicBank} from '../server/logic-bank.ts';

// The fixture answer lives in the test harness; the page only ever receives the public board.
const puzzle = logicBank[0]!.puzzle;

test('offline logic riddle plays end to end with broken-clue feedback, hints and a gated walkthrough',async ({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
  await page.getByRole('button',{name:'Generate logic riddle'}).click();
  const board = page.getByRole('region',{name:'Logic riddle'});
  await expect(board.getByRole('heading',{name:puzzle.title})).toBeVisible();
  await expect(board.getByRole('button',{name:/^Clue 1:/})).toBeVisible();
  const html = await page.content();
  expect(html).not.toContain('"solution"');

  // Ada left of Cleo breaks "Cleo's tower is directly left of Ada's" (clue 5). A wrong value breaks a clue and the clue is highlighted by number.
  await board.getByLabel('Tower 1, Keeper').selectOption({label:'Ada'});
  await board.getByLabel('Tower 3, Keeper').selectOption({label:'Cleo'});
  await board.getByRole('button',{name:'Check riddle'}).click();
  await expect(board.getByRole('status')).toContainText(/Clue 5/);
  await expect(board.getByRole('button',{name:'Reveal walkthrough · spoiler'})).toHaveCount(0);

  await board.getByRole('button',{name:'Clear grid'}).click();
  await board.getByRole('button',{name:'Get a hint'}).click();
  await expect(board.getByRole('list',{name:'Hints used'})).toBeVisible();
  await expect(board.getByRole('button',{name:'Reveal walkthrough · spoiler'})).toBeVisible();

  const n = puzzle.categories[0]!.values.length;
  for (let c = 0;c < puzzle.categories.length;c++) {
    for (let p = 0;p < n;p++) {
      const label = puzzle.categories[c]!.values[puzzle.solution[c]![p]!]!;
      await board.getByLabel(`Tower ${p + 1}, ${puzzle.categories[c]!.name}`).selectOption({label});
    }
  }
  await expect(board.getByText(`${n * puzzle.categories.length} of ${n * puzzle.categories.length} cells filled`)).toBeVisible();
  await board.getByRole('button',{name:'Check riddle'}).click();
  await expect(board.getByRole('region',{name:'Puzzle complete!'})).toBeVisible();
  await page.getByRole('button',{name:'Puzzle map'}).click();
  const map = page.getByRole('dialog',{name:'Puzzle map'});
  await expect(map.getByRole('listitem').filter({hasText:'Logic riddle'})).toContainText(/\bCompleted$/);
});

test('logic riddle fits a small phone without horizontal scrolling',async ({page})=>{
  await page.setViewportSize({width:320,height:700});
  await page.goto('/');
  await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
  await page.getByRole('button',{name:'Generate logic riddle'}).click();
  await expect(page.getByRole('region',{name:'Logic riddle'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
