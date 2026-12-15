import {expect,test} from '@playwright/test';
import {liarsBank} from '../server/liars-bank.ts';

// The fixture answer lives in the test harness; the page only ever receives the public board.
const puzzle = liarsBank[0]!.puzzle;

test('offline truth and lies riddle plays end to end with conflict feedback, hints and a gated walkthrough',async ({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
  await page.getByRole('button',{name:'Generate truth and lies riddle'}).click();
  const board = page.getByRole('region',{name:'Truth and lies riddle'});
  await expect(board.getByRole('heading',{name:puzzle.title})).toBeVisible();
  expect(await page.content()).not.toContain('"solution"');

  // Ana, Ben and Cy all Knights: Ana cannot truthfully say "Ben and Cy are both Knaves". Dee stays undecided so nobody else is judged.
  for (const name of puzzle.people.slice(0,3)) await board.getByLabel(`${name}, type`).selectOption({label:puzzle.truthLabel});
  await board.getByRole('button',{name:'Check riddle'}).click();
  await expect(board.getByRole('status')).toContainText(/Ana's statement conflicts with your picks/);
  await expect(board.getByRole('button',{name:'Reveal walkthrough · spoiler'})).toHaveCount(0);

  await board.getByRole('button',{name:'Clear'}).click();
  await board.getByRole('button',{name:'Get a hint'}).click();
  await expect(board.getByRole('list',{name:'Hints used'})).toBeVisible();
  await expect(board.getByRole('button',{name:'Reveal walkthrough · spoiler'})).toBeVisible();

  for (const [i,name] of puzzle.people.entries()) {
    await board.getByLabel(`${name}, type`).selectOption({label:puzzle.solution[i] ? puzzle.truthLabel : puzzle.lieLabel});
  }
  await board.getByRole('button',{name:'Check riddle'}).click();
  await expect(board.getByRole('region',{name:'Puzzle complete!'})).toBeVisible();
  await board.getByRole('button',{name:'Reveal walkthrough · spoiler'}).click();
  await expect(board.getByRole('region',{name:'Riddle walkthrough'})).toBeVisible();
  await page.getByRole('button',{name:'Puzzle map'}).click();
  const map = page.getByRole('dialog',{name:'Puzzle map'});
  await expect(map.getByRole('listitem').filter({hasText:'Truth and lies'})).toContainText(/\bCompleted$/);
});

test('truth and lies riddle fits a small phone without horizontal scrolling',async ({page})=>{
  await page.setViewportSize({width:320,height:700});
  await page.goto('/');
  await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
  await page.getByRole('button',{name:'Generate truth and lies riddle'}).click();
  await expect(page.getByRole('region',{name:'Truth and lies riddle'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
