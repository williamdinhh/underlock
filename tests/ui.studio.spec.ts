import {expect,test} from '@playwright/test';

test('offline studio has a playable teaser and fits a small phone',async ({page})=>{
  await page.setViewportSize({width:320,height:680});
  await page.goto('/');
  await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
  const studio = page.getByRole('region',{name:'Challenge board'});
  await expect(page.getByRole('dialog',{name:'Puzzle Studio'})).toHaveCount(0);
  await expect(studio.getByRole('button',{name:'Surprise me'})).toBeDisabled();
  await studio.getByText('Bring your own',{exact:true}).click();
  await studio.getByRole('button',{name:'Brain teaser',exact:true}).click();
  await studio.getByLabel('Your candidate').fill('4271');
  await studio.getByRole('button',{name:'Check answer'}).click();
  await expect(studio.getByText('That opens the lock.')).toBeVisible();
  await expect(studio.getByRole('region',{name:'Puzzle complete!'})).toBeVisible();
  await page.getByRole('button',{name:'Puzzle map'}).click();
  const map = page.getByRole('dialog',{name:'Puzzle map'});
  await expect(map.getByRole('listitem').filter({hasText:'Brain teaser'})).toContainText(/\bCompleted$/);
  await map.getByRole('button',{name:'Close panel'}).click();
  await page.getByRole('button',{name:'Back to puzzle'}).click();
  await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
  await expect(studio.getByLabel('Your candidate')).toHaveValue('4271');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
});

test('assembly hints use the current placements and reset clears the workbench',async ({page})=>{
  await page.route(/\/api\/(session|state)$/,async route=>{
    const response = await route.fetch();
    await route.fulfill({response,json:{...await response.json(),mode:'live'}});
  });
  const pieces = ['Parallax','Astrolabe','Nadir','Quadrant','Zenith','Meridian'].map((label,index)=>({id:`tile${index+1}`,label}));
  await page.route('**/api/assembly-board',route=>route.fulfill({json:{status:'verified',summary:'Verified.',steps:[],assembly:{
    id:'observatory',title:'Test Observatory',difficulty:'hard',columns:3,pieces,clues:['Meridian is in a row above Parallax.'],
  }}}));
  const placements:unknown[] = [];
  await page.route('**/api/assembly-hint',route=>{
    placements.push(route.request().postDataJSON());
    return route.fulfill({json:{used:placements.length,text:placements.length===1 ? 'Try moving Parallax down a row.' : 'Start with the two different rows.'}});
  });
  await page.route('**/api/assembly-guess',route=>route.fulfill({json:{matched:true,remaining:7}}));
  await page.goto('/');
  await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
  await page.getByRole('button',{name:'Generate assembly puzzle'}).click();
  const board = page.getByRole('region',{name:'Assembly puzzle'});
  await board.getByRole('button',{name:'Parallax',exact:true}).click();
  await board.getByRole('button',{name:'Position 1: empty',exact:true}).click();
  await board.getByRole('button',{name:'Get a hint',exact:true}).click();
  await expect(board.getByRole('status')).toHaveText('Try moving Parallax down a row.');
  expect(placements[0]).toEqual({boardId:'observatory',slots:['tile1',null,null,null,null,null]});
  await board.getByRole('button',{name:'Reset board',exact:true}).click();
  await expect(board.getByRole('button',{name:/^Position \d+: empty$/})).toHaveCount(6);
  await expect(board.getByRole('button',{name:'Undo',exact:true})).toBeDisabled();
  await expect(board.getByText('Try moving Parallax down a row.',{exact:true})).toHaveCount(0);
  await board.getByRole('button',{name:/^(Get a hint|Next hint)$/}).click();
  await expect(board.getByRole('status')).toHaveText('Start with the two different rows.');
  expect(placements[1]).toEqual({boardId:'observatory',slots:Array(6).fill(null)});
  for (const [index, piece] of pieces.entries()) {
    await board.getByRole('button',{name:piece.label,exact:true}).click();
    await board.getByRole('button',{name:`Position ${index + 1}: empty`,exact:true}).click();
  }
  await board.getByRole('button',{name:'Check arrangement',exact:true}).click();
  await expect(board.getByRole('region',{name:'Puzzle complete!'}).getByRole('button',{name:'Another puzzle'})).toBeVisible();
  await page.getByRole('button',{name:'Puzzle map'}).click();
  const map = page.getByRole('dialog',{name:'Puzzle map'});
  await expect(map.getByRole('listitem').filter({hasText:'Assembly puzzle'})).toContainText(/\bCompleted$/);
  await expect(map.getByRole('listitem').filter({hasText:'Mini Sudoku'})).toContainText('Not yet completed');
  await map.getByRole('button',{name:'Close panel'}).click();
  await expect(board.getByRole('region',{name:'Puzzle complete!'})).toBeVisible();
});

test('Mini Sudoku opens offline and supports keyboard, touch controls, and reset',async ({page})=>{
  await page.setViewportSize({width:320,height:680});
  await page.goto('/');
  await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
  await page.getByRole('button',{name:/mini Sudoku/i}).click();
  const board = page.getByRole('region',{name:'Number grid puzzle'});
  await expect(board.getByRole('heading',{name:'The Number Garden'})).toBeFocused();
  await board.getByRole('button',{name:'Row 1, column 3, empty'}).click();
  await page.keyboard.press('3');
  await expect(board.getByRole('button',{name:'Row 1, column 3, 3'})).toBeVisible();
  await board.getByRole('button',{name:'2',exact:true}).click();
  await board.getByRole('button',{name:'Check grid'}).click();
  await expect(board.getByRole('status')).toContainText('repeat a number');
  await board.getByRole('button',{name:'Reset',exact:true}).click();
  await expect(board.getByRole('button',{name:'Row 1, column 3, empty'})).toBeVisible();
  await board.getByRole('button',{name:'Another grid'}).click();
  await expect(board.getByRole('button',{name:'Row 1, column 3, 3, given'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
});

test('the visual code walkthrough stays behind a hint and explicit reveal',async ({page})=>{
  await page.route(/\/api\/(session|state)$/,async route=>{
    const response = await route.fetch();
    await route.fulfill({response,json:{...await response.json(),mode:'live'}});
  });
  const clue = {digits:'93172',inPlace:0,present:3};
  let hints = 0, reveals = 0;
  await page.route('**/api/code-board',route=>route.fulfill({json:{
    status:'verified',summary:'Blind solver verified this board.',steps:[],
    board:{id:'test-board',title:'The Vault',difficulty:'expert',clues:[clue]},
  }}));
  await page.route('**/api/code-hint',route=>{
    hints++;
    return route.fulfill({json:{step:{clue,before:30240,remaining:6400},used:hints}});
  });
  await page.route('**/api/code-replay',route=>{
    reveals++;
    return route.fulfill({json:{steps:[{label:'Submit code',observation:'01234',verdict:'match'}],deductions:[{clue,before:30240,remaining:6400}]}});
  });
  await page.route('**/api/code-coach',route=>route.fulfill({json:{
    clue,actualInPlace:1,actualPresent:3,tip:'Which digits could change position?',
  }}));
  await page.goto('/');
  await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
  const studio = page.getByRole('region',{name:'Challenge board'});
  await studio.getByRole('button',{name:'Generate code puzzle'}).click();
  await expect(studio.getByRole('heading',{name:'The Vault'})).toBeVisible();
  await expect(studio.getByRole('button',{name:/Reveal walkthrough/})).toHaveCount(0);
  await expect(studio.getByRole('button',{name:'Ask clue coach'})).toHaveCount(0);
  await studio.getByRole('button',{name:'Get a hint',exact:true}).click();
  await expect(studio.getByText('6,400 remain')).toBeVisible();
  await studio.getByLabel('Your five-digit code').fill('54321');
  await studio.getByRole('button',{name:'Ask clue coach'}).click();
  await expect(studio.getByText('Which digits could change position?')).toBeVisible();
  expect(reveals).toBe(0);
  await studio.getByRole('button',{name:/Reveal walkthrough/}).click();
  await expect(studio.getByRole('heading',{name:'How the clues narrow the code'})).toBeVisible();
  await expect(studio.getByText('01234',{exact:true})).toBeVisible();
  expect(hints).toBe(1);
  expect(reveals).toBe(1);
});

test('Impossible surprise shows only the current station and resets the code input between solves',async ({page})=>{
  await page.route(/\/api\/(session|state)$/,async route=>{
    const response = await route.fetch();
    await route.fulfill({response,json:{...await response.json(),mode:'live'}});
  });
  const base = {status:'verified',summary:'Verified station.',steps:[]};
  const clue = {digits:'93172',inPlace:0,present:3};
  await page.route('**/api/surprise',route=>{
    expect(route.request().postDataJSON()).toEqual({difficulty:'impossible'});
    return route.fulfill({json:{...base,trial:{stage:1,total:3},board:{id:'first',title:'First lock',difficulty:'expert',clues:[clue]}}});
  });
  await page.route('**/api/code-guess',route=>{
    const first = route.request().postDataJSON().boardId==='first';
    return route.fulfill({json:{matched:true,remaining:7,nextStation:first
      ? {...base,trial:{stage:2,total:3},board:{id:'second',title:'Second lock',difficulty:'expert',clues:[clue]}}
      : {...base,trial:{stage:3,total:3},readyToken:'terminal-station'}}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
  const studio = page.getByRole('region',{name:'Challenge board'});
  await studio.getByLabel('Surprise difficulty').selectOption('impossible');
  await studio.getByRole('button',{name:'Surprise me'}).click();
  await expect(studio.getByText('Station 1 of 3')).toBeVisible();
  await expect(studio.getByRole('heading',{name:'Second lock'})).toHaveCount(0);
  await studio.getByLabel('Your five-digit code').fill('01234');
  await studio.getByRole('button',{name:'Check code'}).click();
  await expect(studio.getByText('Station 2 of 3')).toBeVisible();
  await expect(studio.getByLabel('Your five-digit code')).toHaveValue('');
  await studio.getByLabel('Your five-digit code').fill('12340');
  await studio.getByRole('button',{name:'Check code'}).click();
  await expect(studio.getByText('Station 3 of 3')).toBeVisible();
  await expect(studio.getByRole('button',{name:'Enter final station'})).toBeVisible();
});

test('puzzle finder opens a dialog and returns focus to the active puzzle workspace', async ({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Seat amber token'}).click();
  await page.getByRole('button',{name:'Find my puzzle'}).click();
  const finder = page.getByRole('dialog',{name:'Puzzle Start'});
  await expect(finder.getByText('Question 1 of 6')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(finder).toBeHidden();
  await expect(page.getByRole('button',{name:'Find my puzzle'})).toBeFocused();
  await expect(page.getByRole('heading',{name:'The Token Press'})).toBeVisible();
  await expect(page.locator('.move-count')).toHaveText(/01 move/);
});
