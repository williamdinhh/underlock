import {expect,test,type Page} from '@playwright/test';
import {logicBank} from '../server/logic-bank.ts';
import {publicBoard} from '../server/logic.ts';
import type {WalkStep,Walkthrough} from '../shared/walkthrough.ts';

const entry = logicBank[0]!;
const puzzle = entry.puzzle;
const n = puzzle.categories[0]!.values.length;
const every = Array.from({length:n},(_,p)=>p);
const state = (known:boolean) => ({kind:'logic' as const,possible:puzzle.categories.map((category,c)=>category.values.map((_,v)=>known ? [puzzle.solution[c]!.indexOf(v)] : every))});
const step = (title:string,known:boolean,kind:WalkStep['kind']='deduce'):WalkStep => ({title,summary:`${title}.`,reasoning:['First line.','Second line.'],plain:'Plain.',kind,state:state(known)});
const walkthrough:Walkthrough = {kind:'logic',steps:[step('Start with every possibility',false),step('Clue 1 pins down a keeper',false),step('Clue 2 narrows it',false),step('The full answer',true,'done')],intuition:['Look for the clue that names one thing.']};
const board = {...publicBoard(puzzle,'hard'),id:'tutor-board'};

type Mocks = {live?:boolean;tutor?:(body:Record<string,unknown>,call:number)=>{status?:number;json:unknown;delayMs?:number}};

/** Opens the walkthrough. With `live` the session is patched to live mode and the board comes from a mocked generator. */
async function open(page:Page,{live=true,tutor}:Mocks = {}) {
  const requests:Record<string,unknown>[] = [];
  if (live) {
    const patch = async (route:Parameters<Parameters<Page['route']>[1]>[0]) => {
      const response = await route.fetch();
      const data = await response.json();
      await route.fulfill({response,json:{...data,mode:'live'}});
    };
    await page.route('**/api/session',patch);
    await page.route('**/api/state',patch);
    await page.route('**/api/logic-board',route=>route.fulfill({json:{status:'verified',summary:'',steps:[],logic:board}}));
    await page.route('**/api/logic-hint',route=>route.fulfill({json:{text:'Start with clue 1.',used:1}}));
  }
  if (!live) await page.route('**/api/logic-practice',async route=>{
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({response,json:{...data,logic:{...board,id:data.logic?.id}}});
  });
  await page.route('**/api/logic-replay',route=>route.fulfill({json:{steps:[],grid:puzzle.solution,walkthrough}}));
  let calls = 0;
  await page.route('**/api/tutor',async route=>{
    const body = route.request().postDataJSON() as Record<string,unknown>;
    requests.push(body);
    calls++;
    const answer = tutor ? tutor(body,calls) : {json:{reply:`Reply ${calls}.`,questionsLeft:12 - calls}};
    if (answer.delayMs) await new Promise(resolve=>setTimeout(resolve,answer.delayMs));
    await route.fulfill({status:answer.status ?? 200,json:answer.json});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
  await page.getByRole('button',{name:'Generate logic riddle'}).click();
  const riddle = page.getByRole('region',{name:'Logic riddle'});
  await expect(riddle.getByRole('heading',{name:puzzle.title})).toBeVisible();
  await riddle.getByRole('button',{name:'Get a hint'}).click();
  await riddle.getByRole('button',{name:'Reveal walkthrough · spoiler'}).click();
  const player = page.getByRole('region',{name:'Riddle walkthrough'});
  await expect(player.getByRole('group',{name:'Solution walkthrough'})).toBeVisible();
  await player.getByRole('button',{name:'Ask the tutor',exact:true}).click();
  return {player,panel:player.getByRole('region',{name:'Ask the tutor'}),requests};
}

test('quick prompts send their text with the step the player is on',async ({page})=>{
  const {player,panel,requests} = await open(page);
  await expect(panel.getByRole('heading',{name:'Ask the tutor'})).toBeVisible();
  await expect(panel.getByRole('button')).toHaveCount(5);
  await expect(player.getByRole('button',{name:'Ask the tutor',exact:true})).toHaveAttribute('aria-expanded','true');
  await expect(panel.getByText('12 questions left')).toBeVisible();
  await player.getByRole('button',{name:'Next step'}).click();
  await player.getByRole('button',{name:'Next step'}).click();
  await expect(panel.getByText('About step 3',{exact:true})).toBeVisible();
  await panel.getByRole('button',{name:"Why can't it be the other way?"}).click();
  await expect(panel.getByText('Reply 1.')).toBeVisible();
  expect(requests[0]).toMatchObject({kind:'logic',boardId:'tutor-board',step:2,message:"Why can't it be the other way?",history:[]});
  for (const prompt of ['Explain this step more simply.','Give me a small example.','How could I spot this myself next time?']) {
    await expect(panel.getByRole('button',{name:prompt})).toBeEnabled();
  }
  await expect(panel.getByText('11 questions left')).toBeVisible();
});

test('a typed question shows under You and the reply under Tutor, Enter submits, Shift+Enter adds a line',async ({page})=>{
  const {panel,requests} = await open(page,{tutor:()=>({json:{reply:'<b>Bold</b> is just text here.',questionsLeft:11}})});
  const field = panel.getByLabel('Your question');
  await expect(field).toHaveAttribute('maxlength','400');
  await field.fill('Why is step one first?');
  await field.press('Shift+Enter');
  await field.pressSequentially('Thanks');
  expect(await field.inputValue()).toBe('Why is step one first?\nThanks');
  await field.press('Enter');
  const log = panel.getByRole('list',{name:'Conversation'});
  await expect(log.getByRole('listitem').nth(0)).toContainText('You');
  await expect(log.getByRole('listitem').nth(0)).toContainText('Why is step one first?');
  await expect(log.getByRole('listitem').nth(0)).toContainText('About step 1');
  await expect(log.getByRole('listitem').nth(1)).toContainText('Tutor');
  await expect(log.getByRole('listitem').nth(1)).toContainText('<b>Bold</b> is just text here.');
  expect(await log.locator('b').count()).toBe(0);
  await expect(panel.getByText('11 questions left')).toBeVisible();
  expect(requests).toHaveLength(1);
  await field.fill('And the second?');
  await panel.getByRole('button',{name:'Ask',exact:true}).click();
  await expect.poll(()=>requests.length).toBe(2);
  expect((requests[1]!.history as unknown[]).length).toBe(2);
});

test('while the tutor thinks the controls are disabled and busy',async ({page})=>{
  const {panel,requests} = await open(page,{tutor:()=>({json:{reply:'Done.',questionsLeft:11},delayMs:700})});
  await panel.getByLabel('Your question').fill('Why?');
  const ask = panel.getByRole('button',{name:'Ask',exact:true});
  await ask.click();
  await expect(panel.getByText('The tutor is thinking…')).toBeVisible();
  await expect(panel).toHaveAttribute('aria-busy','true');
  await expect(ask).toBeDisabled();
  await expect(panel.getByRole('button',{name:'Give me a small example.'})).toBeDisabled();
  await expect(panel.getByText('Done.')).toBeVisible();
  await expect(panel).toHaveAttribute('aria-busy','false');
  expect(requests).toHaveLength(1);
});

test('a failed answer shows the error and Retry sends the same question once more',async ({page})=>{
  const {panel,requests} = await open(page,{tutor:(_,call)=>call === 1 ? {status:503,json:{error:'The tutor could not answer. Try again.'}} : {json:{reply:'Second time lucky.',questionsLeft:11}}});
  await panel.getByLabel('Your question').fill('Why is clue 2 useful?');
  await panel.getByRole('button',{name:'Ask',exact:true}).click();
  await expect(panel.getByRole('alert')).toContainText('The tutor could not answer. Try again.');
  await expect(panel.getByText('12 questions left')).toBeVisible();
  await panel.getByRole('button',{name:'Retry'}).click();
  await expect(panel.getByText('Second time lucky.')).toBeVisible();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  expect(requests.map(request=>request.message)).toEqual(['Why is clue 2 useful?','Why is clue 2 useful?']);
  await expect(panel.getByText('Why is clue 2 useful?')).toHaveCount(1);
  await expect(panel.getByText('11 questions left')).toBeVisible();
});

test('the last question shows the limit message and turns the controls off',async ({page})=>{
  const {panel} = await open(page,{tutor:()=>({status:429,json:{error:'You have used all questions for this puzzle.'}})});
  await panel.getByRole('button',{name:'Give me a small example.'}).click();
  await expect(panel.getByRole('alert')).toContainText('You have used all questions for this puzzle.');
  await expect(panel.getByRole('button',{name:'Retry'})).toHaveCount(0);
  await expect(panel.getByText('0 questions left')).toBeVisible();
  await expect(panel.getByLabel('Your question')).toBeDisabled();
});

test('offline the tutor explains itself and never calls the server',async ({page})=>{
  const {panel,requests} = await open(page,{live:false});
  await expect(panel.getByText('The tutor needs a live connection.')).toBeVisible();
  await expect(panel.getByLabel('Your question')).toBeDisabled();
  await expect(panel.getByRole('button',{name:'Ask',exact:true})).toBeDisabled();
  for (const button of await panel.getByRole('group',{name:'Quick questions'}).getByRole('button').all()) await expect(button).toBeDisabled();
  await page.waitForTimeout(150);
  expect(requests).toHaveLength(0);
});

test('the tutor panel fits a 320px screen without sideways scrolling',async ({page})=>{
  await page.setViewportSize({width:320,height:700});
  const {panel} = await open(page,{tutor:()=>({json:{reply:'A long reply '.repeat(40).trim(),questionsLeft:11}})});
  await panel.getByRole('button',{name:'Explain this step more simply.'}).click();
  await expect(panel.getByText('A long reply',{exact:false})).toBeVisible();
  await panel.scrollIntoViewIfNeeded();
  const overflow = await page.evaluate(()=>document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const box = await panel.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(320);
  for (const button of await panel.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test('the tutor is closed by default and the button toggles it',async ({page})=>{
  const {player,panel} = await open(page);
  const button = player.getByRole('button',{name:'Ask the tutor',exact:true});
  await button.click();
  await expect(panel).toBeHidden();
  await expect(button).toHaveAttribute('aria-expanded','false');
  await button.click();
  await expect(panel).toBeVisible();
});
