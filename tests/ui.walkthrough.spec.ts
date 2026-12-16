import {expect,test,type Locator,type Page} from '@playwright/test';
import {logicBank} from '../server/logic-bank.ts';
import {liarsBank} from '../server/liars-bank.ts';
import {publicBoard} from '../server/logic.ts';
import {liarsPublic} from '../server/liars.ts';
import {pickFirst} from './riddle-helpers.ts';
import type {WalkStep,Walkthrough} from '../shared/walkthrough.ts';

const logic = logicBank[0]!.puzzle;
const liars = liarsBank[0]!.puzzle;
const n = logic.categories[0]!.values.length;

// Candidate positions per value: `known` fixes some values to one position, the rest keep every position open.
const everyPosition = Array.from({length:n},(_,p)=>p);
function matrix(rule:(c:number,v:number)=>number[]) {
  return {kind:'logic' as const,possible:logic.categories.map((_,c)=>logic.categories[c]!.values.map((_,v)=>rule(c,v)))};
}
const logicSteps:WalkStep[] = [
  {title:'Start with every possibility',summary:'Nothing is known yet.',reasoning:['Every value could sit in any position.','The clues will rule options out one at a time.','Read clue 1 first.'],plain:'Imagine every card face down.',kind:'deduce',state:matrix(()=>everyPosition)},
  {title:'Clue 1 pins down the first value',summary:'The first keeper is now fixed.',reasoning:['Clue 1 names the first keeper directly.','Only one position fits that clue.','So every other position is crossed out for them.'],plain:'Clue 1 is a direct pointer.',why:'A clue that names one spot leaves no other spot.',check:'Try placing them anywhere else and clue 1 breaks.',clue:1,dependsOn:[0],kind:'deduce',state:matrix((c,v)=>c===0&&v===0?[0]:everyPosition)},
  {title:'What if the second value is in the middle',summary:'Try the middle spot.',reasoning:['Suppose the second value is in the middle.','Then clue 2 would need its neighbour to match.','Follow that through.'],plain:'Pretend it is true and see what happens.',clue:2,dependsOn:[1],kind:'assume',state:matrix((c,v)=>c===0&&v===0?[0]:c===0&&v===1?[1]:everyPosition)},
  {title:'That cannot work',summary:'The middle spot is impossible.',reasoning:['Clue 2 needs a neighbour that is already taken.','So the middle spot fails.','Cross it out.'],plain:'The pretend version collides with a fact.',why:'If an assumption forces a clash, it is false.',check:'Count the neighbours of the middle spot.',clue:2,dependsOn:[1,2],kind:'contradiction',state:matrix((c,v)=>c===0&&v===0?[0]:c===0&&v===1?everyPosition.filter(p=>p!==1):everyPosition)},
  {title:'The full answer',summary:'Every value is placed.',reasoning:['All values are now certain.','Every clue holds with this arrangement.','That is the solution.'],plain:'All the cards are face up.',dependsOn:[1,3],kind:'done',state:matrix((c,v)=>[logicBank[0]!.puzzle.solution[c]!.indexOf(v)])},
];
const logicWalkthrough:Walkthrough = {kind:'logic',steps:logicSteps,intuition:['Start with clues that name a single thing.','Try a what-if when two clues interact.','A clash means the what-if is false.','Finish by checking every clue.']};

const lState = (states:number[],assumed:number[]=[]) => ({kind:'liars' as const,states,assumed});
const unknown = liars.people.map(()=>-1);
const liarsSteps:WalkStep[] = [
  {title:'Nobody is known yet',summary:'Start from the first statement.',reasoning:['No one is decided.','Look for a statement that cannot be true.','Statement 1 is a good start.'],plain:'We know nothing yet.',kind:'deduce',state:lState(unknown)},
  {title:`Assume ${liars.people[0]} is a ${liars.truthLabel}`,summary:'A what-if about the first speaker.',reasoning:['Suppose the first speaker tells the truth.','Then their statement must hold.','Check what that forces.'],plain:'Pretend they never lie.',clue:1,dependsOn:[0],kind:'assume',state:lState(unknown.map((_,i)=>i===0?1:-1),[0])},
  {title:'That cannot work',summary:'The assumption clashes.',reasoning:['Their statement would be false.','A truth-teller cannot say a false thing.','So the assumption is wrong.'],plain:'They would be lying.',why:'Truth-tellers only say true things.',check:'Re-read statement 1.',clue:1,dependsOn:[1],kind:'contradiction',state:lState(unknown.map((_,i)=>i===0?0:-1))},
  {title:'The full answer',summary:'Everyone is decided.',reasoning:['Each person is now known.','Every statement holds.','That is the solution.'],plain:'Everything fits.',dependsOn:[2],kind:'done',state:lState(liars.solution.map(v=>v?1:0))},
];
const liarsWalkthrough:Walkthrough = {kind:'liars',steps:liarsSteps,intuition:['Pick a speaker and test them.','A clash flips the assumption.','Then follow the consequences.','Check all statements at the end.']};

// The bank is shuffled, so pin the board the walkthrough fixtures are written for (keep the real board id).
async function pin(page:Page,url:string,key:'logic'|'liars',board:object) {
  await page.route(url,async route=>{
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({response,json:{...data,[key]:{...board,id:data[key]?.id}}});
  });
}
async function openLogic(page:Page) {
  await pin(page,'**/api/logic-practice','logic',publicBoard(logic,'hard'));
  await page.goto('/');
  await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
  await page.getByRole('button',{name:'Generate logic riddle'}).click();
  const board = page.getByRole('region',{name:'Logic riddle'});
  await expect(board.getByRole('heading',{name:logic.title})).toBeVisible();
  return board;
}
async function openLiars(page:Page) {
  await pin(page,'**/api/liars-practice','liars',liarsPublic(liars,'hard'));
  await page.goto('/');
  await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
  await page.getByRole('button',{name:'Generate truth and lies riddle'}).click();
  const board = page.getByRole('region',{name:'Truth and lies riddle'});
  await expect(board.getByRole('heading',{name:liars.title})).toBeVisible();
  return board;
}
async function revealLogic(page:Page) {
  await page.route('**/api/logic-hint',route=>route.fulfill({json:{text:'Start with clue 1.',used:1}}));
  await page.route('**/api/logic-replay',route=>route.fulfill({json:{steps:[],grid:logic.solution,walkthrough:logicWalkthrough}}));
  const board = await openLogic(page);
  await board.getByRole('button',{name:'Get a hint'}).click();
  await board.getByRole('button',{name:'Reveal walkthrough · spoiler'}).click();
  const player = page.getByRole('region',{name:'Riddle walkthrough'}).getByRole('group',{name:'Solution walkthrough'});
  await expect(player).toBeVisible();
  return player;
}

const next = (player:Locator) => player.getByRole('button',{name:'Next step'});

test('first step is one calm card: title, one line and a big Next step button',async ({page})=>{
  const player = await revealLogic(page);
  await expect(player.getByText('Step 1 of 5')).toBeVisible();
  await expect(player.getByRole('heading',{name:'Start with every possibility'})).toBeVisible();
  await expect(player.getByText('Nothing is known yet.')).toBeVisible();
  await expect(next(player)).toBeVisible();
  await expect(player.getByRole('button',{name:'Back'})).toHaveCount(0);
  await expect(player.locator('table')).toHaveCount(0);
  await expect(player.getByText('Every value could sit in any position.')).toHaveCount(0);
  await expect(player.getByText(logic.clues[0]!.text)).toHaveCount(0);
  const words = await player.evaluate(el=>{const c=el.cloneNode(true) as HTMLElement;c.querySelectorAll('table,.visually-hidden').forEach(n=>n.remove());return (c.innerText||'').split(/\s+/).filter(Boolean).length;});
  expect(words).toBeLessThanOrEqual(120);
  const box = await next(player).boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
});

test('Next advances one step at a time and the board and clue strip follow',async ({page})=>{
  const player = await revealLogic(page);
  await next(player).click();
  await expect(player.getByText('Step 2 of 5')).toBeVisible();
  await expect(player.getByRole('heading',{name:'Clue 1 pins down the first value'})).toBeFocused();
  await expect(player.locator('.sw-strip')).toContainText(logic.clues[0]!.text);
  await expect(player.locator('.sw-strip')).not.toContainText(logic.clues[1]!.text);
  await expect(player.locator('table')).toHaveCount(1);
  await expect(player.locator('.sw-pop').first()).toBeVisible();
  await expect(player.getByRole('button',{name:'Back'})).toBeVisible();
  await next(player).click();
  await expect(player.getByText('What if...',{exact:true})).toBeVisible();
  await expect(player.locator('.sw-assumed').first()).toBeVisible();
  await expect(player.locator('.sw-strip')).toContainText(logic.clues[1]!.text);
  await next(player).click();
  await expect(player.getByText('That cannot work',{exact:true}).first()).toBeVisible();
  await expect(player.getByRole('heading',{name:'The intuition'})).toHaveCount(0);
  await player.getByRole('button',{name:'Back'}).click();
  await expect(player.getByText('Step 3 of 5')).toBeVisible();
});

test('Explain opens the reasoning inline, swaps to everyday words and shows why and the check',async ({page})=>{
  const player = await revealLogic(page);
  await next(player).click();
  await next(player).click();
  await next(player).click();
  const explain = player.getByRole('button',{name:'Explain',exact:true});
  await expect(explain).toHaveAttribute('aria-expanded','false');
  await expect(player.getByText('Cross it out.')).toHaveCount(0);
  await explain.click();
  await expect(explain).toHaveAttribute('aria-expanded','true');
  await expect(player.getByText('Clue 2 needs a neighbour that is already taken.')).toBeVisible();
  await expect(player.getByText('If an assumption forces a clash, it is false.')).toBeVisible();
  await expect(player.getByText('Count the neighbours of the middle spot.')).toBeVisible();
  await expect(player.getByText(/Builds on steps/)).toContainText('2 and 3');
  await player.getByRole('button',{name:'In everyday words'}).click();
  await expect(player.getByText('The pretend version collides with a fact.')).toBeVisible();
  await expect(player.getByText('Cross it out.')).toHaveCount(0);
  await player.getByRole('button',{name:'Full reasoning'}).click();
  await expect(player.getByText('Cross it out.')).toBeVisible();
  await player.getByRole('button',{name:'Go to step 2'}).click();
  await expect(player.getByText('Step 2 of 5')).toBeVisible();
  await explain.click();
  await expect(player.getByText('Cross it out.')).toHaveCount(0);
});

test('All clues opens a popover listing every clue and Escape closes it',async ({page})=>{
  const player = await revealLogic(page);
  await next(player).click();
  const button = player.getByRole('button',{name:'All clues'});
  await button.click();
  const dialog = player.getByRole('dialog',{name:'All clues'});
  for (const clue of logic.clues) await expect(dialog).toContainText(clue.text);
  await expect(dialog.locator('li[aria-current="step"]')).toContainText(logic.clues[0]!.text);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('the last step shows Solved, the final answer and the intuition with More',async ({page})=>{
  const player = await revealLogic(page);
  for (let i = 0; i < 4; i++) await next(player).click();
  await expect(player.getByText('Step 5 of 5')).toBeVisible();
  await expect(player.getByText('Solved',{exact:true})).toBeVisible();
  await expect(player.getByRole('heading',{name:'The intuition'})).toBeVisible();
  await expect(player.getByText('Start with clues that name a single thing.')).toBeVisible();
  await expect(player.getByText('Try a what-if when two clues interact.')).toBeVisible();
  await expect(player.getByText('A clash means the what-if is false.')).toHaveCount(0);
  await player.getByRole('button',{name:'More'}).click();
  await expect(player.getByText('A clash means the what-if is false.')).toBeVisible();
  await expect(player.getByText('Finish by checking every clue.')).toBeVisible();
  await expect(player.getByRole('button',{name:'Start over'})).toBeVisible();
  await expect(next(player)).toHaveCount(0);
});

test('Show every step as text lists everything and can return',async ({page})=>{
  const player = await revealLogic(page);
  await player.getByRole('button',{name:'Show every step as text'}).click();
  for (const step of logicSteps) for (const line of step.reasoning) await expect(player.getByText(line,{exact:true})).toBeVisible();
  await expect(player.getByRole('heading',{name:'The intuition'})).toBeVisible();
  await expect(player.getByText('A clash means the what-if is false.')).toBeVisible();
  await expect(next(player)).toHaveCount(0);
  await player.getByRole('button',{name:'Step through one at a time'}).click();
  await expect(player.getByText('Step 1 of 5')).toBeVisible();
});

test('Play advances on its own and Pause stops it',async ({page})=>{
  const player = await revealLogic(page);
  await player.getByRole('button',{name:'Play',exact:true}).click();
  await expect(player.getByRole('button',{name:'Pause'})).toBeVisible();
  await expect(player.getByText('Step 2 of 5')).toBeVisible({timeout:8000});
  await player.getByRole('button',{name:'Pause'}).click();
  await page.waitForTimeout(1500);
  await expect(player.getByText('Step 2 of 5')).toBeVisible();
});

test('arrow keys and space step through',async ({page})=>{
  const player = await revealLogic(page);
  await next(player).focus();
  await page.keyboard.press('ArrowRight');
  await expect(player.getByText('Step 2 of 5')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(player.getByText('Step 3 of 5')).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(player.getByText('Step 2 of 5')).toBeVisible();
  await next(player).focus();
  await page.keyboard.press(' ');
  await expect(player.getByText('Step 3 of 5')).toBeVisible();
});

test('reduced motion defaults to the text list',async ({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  const player = await revealLogic(page);
  for (const step of logicSteps) for (const line of step.reasoning) await expect(player.getByText(line,{exact:true})).toBeVisible({timeout:500});
  await expect(player.getByRole('heading',{name:'The intuition'})).toBeVisible({timeout:500});
  await player.getByRole('button',{name:'Step through one at a time'}).click();
  await expect(player.getByText('Step 1 of 5')).toBeVisible();
});

test('the walkthrough card fits 1280x720 at every step without scrolling inside',async ({page})=>{
  await page.setViewportSize({width:1280,height:720});
  const player = await revealLogic(page);
  await player.getByRole('button',{name:'Explain',exact:true}).click();
  for (let i = 0; i < logicSteps.length; i++) {
    const box = await player.boundingBox();
    expect(box!.height).toBeLessThanOrEqual(720);
    expect(await player.evaluate(el=>el.scrollHeight<=el.clientHeight+1)).toBe(true);
    if (i < logicSteps.length - 1) await next(player).click();
  }
});

test('liars walkthrough fills in people and marks assumed ones with text',async ({page})=>{
  await page.route('**/api/liars-hint',route=>route.fulfill({json:{text:'Start with statement 1.',used:1}}));
  await page.route('**/api/liars-replay',route=>route.fulfill({json:{steps:[],states:liars.solution.map(v=>v?1:0),walkthrough:liarsWalkthrough}}));
  const board = await openLiars(page);
  await board.getByRole('button',{name:'Get a hint'}).click();
  await board.getByRole('button',{name:'Reveal walkthrough · spoiler'}).click();
  const player = page.getByRole('region',{name:'Riddle walkthrough'}).getByRole('group',{name:'Solution walkthrough'});
  await next(player).click();
  await expect(player.getByText('unknown').first()).toBeVisible();
  await expect(player.getByText('(assumed)')).toBeVisible();
  await expect(player.getByText('What if...',{exact:true})).toBeVisible();
  await next(player).click();
  await expect(player.getByText('(assumed)')).toHaveCount(0);
  await next(player).click();
  await expect(player.getByRole('heading',{name:'The intuition'})).toBeVisible();
  await expect(player.getByText(liars.truthLabel,{exact:true}).first()).toBeVisible();
});

test('walkthrough at 320px has no horizontal scroll',async ({page})=>{
  await page.setViewportSize({width:320,height:700});
  const player = await revealLogic(page);
  for (let i = 0; i < 4; i++) { await next(player).click(); expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320); }
  await player.getByRole('button',{name:'Show every step as text'}).click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('check limits: master shows only not solved yet and checks left; running out disables Check and offers the walkthrough',async ({page})=>{
  let calls = 0;
  await page.route('**/api/logic-guess',route=>{
    calls += 1;
    if (calls === 1) return route.fulfill({json:{matched:false,attempts:1,checksLeft:1}});
    return route.fulfill({status:429,json:{error:'No checks left. Use a hint or open the walkthrough.'}});
  });
  await page.route('**/api/logic-replay',route=>route.fulfill({json:{steps:[],grid:logic.solution,walkthrough:logicWalkthrough}}));
  const board = await openLogic(page);
  await pickFirst(board,'Tower 1, Keeper');
  await board.getByRole('button',{name:'Check riddle'}).click();
  await expect(board.getByRole('status')).toHaveText('Not solved yet.');
  await expect(board.getByText('1 check left')).toBeVisible();
  await expect(board.getByRole('button',{name:/^Clue \d+:/}).first()).not.toHaveClass(/broken/);
  await expect(board.locator('.logic-clues li.broken')).toHaveCount(0);
  await expect(board.getByRole('button',{name:'Reveal walkthrough · spoiler'})).toHaveCount(0);

  await board.getByRole('button',{name:'Check riddle'}).click();
  await expect(board.getByRole('status')).toContainText('No checks left. Use a hint or open the walkthrough.');
  await expect(board.getByRole('button',{name:'Check riddle'})).toBeDisabled();
  await expect(board.getByText('0 checks left')).toBeVisible();
  await board.getByRole('button',{name:'Reveal walkthrough · spoiler'}).click();
  await expect(page.getByRole('group',{name:'Solution walkthrough'})).toBeVisible();
});

test('check limits: expert shows only how many clues are broken',async ({page})=>{
  await page.route('**/api/logic-guess',route=>route.fulfill({json:{matched:false,attempts:1,checksLeft:4,brokenCount:2}}));
  const board = await openLogic(page);
  await pickFirst(board,'Tower 1, Keeper');
  await board.getByRole('button',{name:'Check riddle'}).click();
  await expect(board.getByRole('status')).toHaveText('2 clues are broken.');
  await expect(board.getByText('4 checks left')).toBeVisible();
  await expect(board.locator('.logic-clues li.broken')).toHaveCount(0);
});
