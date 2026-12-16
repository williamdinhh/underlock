import {expect,test,type BrowserContext,type Page} from '@playwright/test';

// The workshop caps live rooms at 96 and every browser context opens one, so this spec shares one context
// (and one room) across its tests and resets the browser state between them.
test.describe.configure({mode:'serial'});
let context:BrowserContext;
let page:Page;
test.beforeAll(async ({browser},info) => {
  const baseURL = info.project.use.baseURL!;
  context = await browser.newContext({baseURL,viewport:info.project.use.viewport,
    storageState:{cookies:[],origins:[{origin:baseURL,localStorage:[{name:'underlock-puzzle-profile',value:'"skip"'}]}]}});
  page = await context.newPage();
});
test.afterAll(async () => { await context.close(); });
test.beforeEach(async () => {
  await page.unrouteAll({behavior:'ignoreErrors'});
  await page.goto('/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('underlock-puzzle-profile','"skip"'); });
});

const create = (page:Page) => page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
const studio = (page:Page) => page.getByRole('region',{name:'Challenge board'});
const panel = (page:Page,type:string) => page.locator(`details.how-to-play[data-type="${type}"]`);

async function live(page:Page) {
  await page.route(/\/api\/(session|state)$/,async route => {
    const response = await route.fetch();
    await route.fulfill({response,json:{...await response.json(),mode:'live'}});
  });
}

const base = {status:'verified',summary:'Verified.',steps:[]};
const clue = {digits:'93172',inPlace:0,present:3};
const pieces = ['Parallax','Astrolabe','Nadir','Quadrant','Zenith','Meridian'].map((label,index) => ({id:`tile${index + 1}`,label}));

/** The panel opens itself the first time a type is seen: check it, close it, then open it again by hand. */
async function expectHowTo(page:Page,type:string) {
  const box = panel(page,type);
  await expect(box).toBeVisible();
  await expect(box.locator('summary')).toHaveText('How to play');
  await expect(box.locator('summary')).toHaveCSS('min-height','44px');
  await expect(box).toHaveJSProperty('open',true);
  await box.locator('summary').click();
  await expect(box).toHaveJSProperty('open',false);
  await box.locator('summary').click();
  await expect(box.locator('li').first()).toBeVisible();
}

test.describe('How to play on every board',() => {
  test('logic riddle, truth and lies, movement, Mini Sudoku and brain teaser (offline)',async () => {
    for (const [generate,region] of [['Generate logic riddle','Logic riddle'],['Generate truth and lies riddle','Truth and lies riddle']]) {
      await page.goto('/');
      await create(page);
      await studio(page).getByRole('button',{name:generate}).click();
      const board = page.getByRole('region',{name:region});
      await expect(board).toBeVisible();
      // Riddles keep their one-screen fit, so How to play is a header popover rather than an extra row.
      await expect(board.getByRole('region',{name:'How to play'})).toHaveCount(0);
      await board.getByRole('button',{name:'How to play'}).click();
      const pop = board.getByRole('region',{name:'How to play'});
      await expect(pop.locator('li').first()).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(pop).toHaveCount(0);
    }
    for (const [open,type] of [
      [async () => studio(page).getByRole('button',{name:'Play a movement puzzle'}).click(),'movement'],
      [async () => studio(page).getByRole('button',{name:/mini Sudoku/i}).click(),'sudoku'],
    ] as const) {
      await page.goto('/');
      await create(page);
      await open();
      await expect(panel(page,type)).toBeVisible();
      await expectHowTo(page,type);
    }
    await page.goto('/');
    await create(page);
    await studio(page).getByText('Bring your own',{exact:true}).click();
    await studio(page).getByRole('button',{name:'Brain teaser',exact:true}).click();
    await expectHowTo(page,'teaser');
  });

  test('the first 3D machine keeps its single How to play and adds the template text',async () => {
    await page.goto('/');
    await expect(page.getByText('How to play',{exact:true})).toHaveCount(1);
    await page.getByText('How to play',{exact:true}).click();
    await expect(page.getByText('Press the controls, or select a part in the 3D view.')).toBeVisible();
    await expect(page.getByRole('region',{name:'Practice puzzle'})).toBeVisible();
  });

  test('a designed machine shows its sanitised line inside the same panel',async () => {
    await page.route(/\/api\/(session|state)$/,async route => {
      const response = await route.fetch();
      const data = await response.json();
      await route.fulfill({response,json:{...data,game:{...data.game,howToPlay:'Try each control once, then compare what changed.'}}});
    });
    await page.goto('/');
    await page.getByText('How to play',{exact:true}).click();
    await expect(page.getByText('Try each control once, then compare what changed.')).toBeVisible();
  });

  test('code, linked, escape and assembly boards (live, mocked)',async () => {
    await live(page);
    await page.route('**/api/code-board',route => route.fulfill({json:{...base,board:{id:'c1',title:'The Vault',difficulty:'expert',clues:[clue]}}}));
    await page.route('**/api/linked-board',route => route.fulfill({json:{...base,board:{id:'l1',title:'Twin Locks',difficulty:'expert',stage:1,clues:[clue]}}}));
    // The real escape route opens an assembly station flagged experience: 'escape' (no trial field).
    await page.route('**/api/escape-board',route => route.fulfill({json:{...base,assembly:{id:'x1',title:'First station',difficulty:'expert',columns:3,pieces,clues:['Meridian is in a row above Parallax.'],experience:'escape'}}}));
    await page.route('**/api/assembly-board',route => route.fulfill({json:{...base,assembly:{id:'a1',title:'Test Observatory',difficulty:'hard',columns:3,pieces,clues:['Meridian is in a row above Parallax.']}}}));
    for (const [button,heading,type] of [
      ['Generate code puzzle','The Vault','code'],['Generate linked locks','Twin Locks','linked'],
      ['Create escape route','First station','escape'],['Generate assembly puzzle','Test Observatory','assembly'],
    ] as const) {
      await page.goto('/');
      await create(page);
      await studio(page).getByRole('button',{name:button}).click();
      await expect(studio(page).getByRole('heading',{name:heading})).toBeVisible();
      await expectHowTo(page,type);
    }
    // The escape station counts as an escape play, never as an assembly play.
    const tally = await page.evaluate(() => JSON.parse(localStorage.getItem('underlock-play-tally') ?? '{}'));
    expect(tally.escape?.played).toBe(1);
    expect(tally.assembly?.played).toBe(1);
  });

  test('a designer-written line appears on a riddle only when the server sent it, with the template alongside',async () => {
    await page.route('**/api/logic-practice',async route => {
      const response = await route.fetch();
      const data = await response.json();
      await route.fulfill({response,json:{...data,logic:{...data.logic,howToPlay:'Read every clue and fill the grid one cell at a time.'}}});
    });
    await page.goto('/');
    await create(page);
    await studio(page).getByRole('button',{name:'Generate logic riddle'}).click();
    await page.getByRole('region',{name:'Logic riddle'}).getByRole('button',{name:'How to play'}).click();
    const pop = page.getByRole('region',{name:'How to play'});
    await expect(pop.getByText('Read every clue and fill the grid one cell at a time.')).toBeVisible();
    await expect(pop.locator('li').first()).toBeVisible();
  });

  test('the panel opens the first time a type is seen, is closed afterwards and the choice is remembered',async () => {
    await page.goto('/');
    await create(page);
    await studio(page).getByRole('button',{name:/mini Sudoku/i}).click();
    await expect(panel(page,'sudoku')).toHaveJSProperty('open',true);
    expect(await page.evaluate(() => localStorage.getItem('underlock-howto-seen'))).toContain('sudoku');
    await page.goto('/');
    await create(page);
    await studio(page).getByRole('button',{name:/mini Sudoku/i}).click();
    await expect(panel(page,'sudoku')).toHaveJSProperty('open',false);
    await expect(panel(page,'sudoku').locator('li').first()).toBeHidden();
  });
});

test.describe('Next for you and Bring your own',() => {
  test('Bring your own is collapsed by default and holds the three options in one group',async () => {
    await page.goto('/');
    await create(page);
    const board = studio(page);
    await expect(board.locator('details.bring-own')).toHaveJSProperty('open',false);
    await expect(board.getByRole('button',{name:'Brain teaser',exact:true})).toBeHidden();
    await expect(board.getByRole('button',{name:/Load a machine/})).toBeHidden();
    await expect(board.getByRole('button',{name:'Design an idea'})).toBeHidden();
    await board.getByText('Bring your own',{exact:true}).click();
    const group = board.getByRole('group',{name:'Bring your own'});
    await expect(group.getByRole('button')).toHaveText(['Brain teaser','Load a machine (advanced)','Design an idea']);
    await group.getByRole('button',{name:'Load a machine (advanced)'}).click();
    await expect(board.getByRole('group',{name:'Challenge type'})).toBeVisible();
    await expect(board.getByRole('group',{name:'Load a machine (advanced)'})).toBeVisible();
    await expect(board.getByLabel('Machine JSON')).toBeVisible();
    await board.getByRole('button',{name:'Create a puzzle',exact:true}).click();
    await expect(board.getByRole('region',{name:'Next for you'})).toBeVisible();
  });

  test('a fresh player is offered a puzzle, with one primary action and nothing generated on load',async () => {
    const posts:string[] = [];
    const watch = (request:{method():string;url():string}) => { if (request.method() === 'POST' && request.url().includes('/api/') && !/\/api\/(session|calibrate)$/.test(request.url())) posts.push(request.url()); };
    page.on('request',watch);
    await page.goto('/');
    await create(page);
    const card = studio(page).getByRole('region',{name:'Next for you'});
    await expect(card.getByText('Fill a logic grid')).toBeVisible();
    await expect(card.getByText('You have not tried this type yet.')).toBeVisible();
    await expect(card.getByRole('button',{name:'Play this'})).toBeEnabled();
    await expect(studio(page).locator('button.primary:visible')).toHaveCount(1);
    page.off('request',watch);
    expect(posts).toEqual([]);
  });

  test('after one is played the recommendation moves to a different type and Different one walks the list',async () => {
    await page.goto('/');
    await create(page);
    let card = studio(page).getByRole('region',{name:'Next for you'});
    await card.getByRole('button',{name:'Play this'}).click();
    await expect(page.getByRole('region',{name:'Logic riddle'})).toBeVisible();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('underlock-play-tally') ?? '{}').logic?.played)).toBe(1);
    await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
    card = studio(page).getByRole('region',{name:'Next for you'});
    await expect(card.getByText('Fill a logic grid')).toHaveCount(0);
    const first = await card.locator('.next-pick').innerText();
    await card.getByRole('button',{name:'Different one'}).click();
    expect(await card.locator('.next-pick').innerText()).not.toBe(first);
  });

  test('a solved tally in storage recommends another type, and Play this opens it',async () => {
    await page.evaluate(() => localStorage.setItem('underlock-play-tally',JSON.stringify({logic:{played:2,solved:2,hints:0,walkthrough:0,tutor:0,ms:240000}})));
    await page.goto('/');
    await create(page);
    const card = studio(page).getByRole('region',{name:'Next for you'});
    await expect(card.getByText('Find who lies')).toBeVisible();
    await card.getByRole('button',{name:'Play this'}).click();
    await expect(page.getByRole('region',{name:'Truth and lies riddle'})).toBeVisible();
  });

  test('live, Play this asks for the recommended type once and only after the click',async () => {
    await live(page);
    await page.evaluate(() => localStorage.setItem('underlock-play-tally',JSON.stringify({logic:{played:1,solved:1,hints:0,walkthrough:0,tutor:0,ms:60000}})));
    const requests:unknown[] = [];
    await page.route('**/api/liars-board',route => {
      requests.push(route.request().postDataJSON());
      return route.fulfill({json:{...base,liars:{id:'l',title:'Gate Keepers',story:'Two keepers guard a gate.',difficulty:'hard',people:['Ana','Ben'],truthLabel:'Knight',lieLabel:'Knave',statements:[{speaker:'Ana',text:'Ben is a Knave.'}]}}});
    });
    await page.goto('/');
    await create(page);
    expect(requests).toHaveLength(0);
    await studio(page).getByRole('region',{name:'Next for you'}).getByRole('button',{name:'Play this'}).click();
    await expect(page.getByRole('region',{name:'Truth and lies riddle'})).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({difficulty:expect.stringMatching(/^(hard|expert|master)$/)});
  });
});
