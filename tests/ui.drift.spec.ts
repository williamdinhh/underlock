import {expect,test} from '@playwright/test';

test('the shared creation screen offers different movement games offline',async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/');
  await expect(page.getByRole('button',{name:'Play Drift Courier'})).toHaveCount(0);
  await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
  await page.getByRole('button',{name:'Play a movement puzzle',exact:true}).click();
  const game = page.getByRole('region',{name:'Drift Courier puzzle'});
  await expect(game.getByRole('heading',{name:'First Delivery'})).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(game.getByLabel('1 moves')).toBeVisible();
  await game.getByRole('button',{name:'Undo',exact:true}).click();
  await expect(game.getByLabel('0 moves')).toBeVisible();
  for (const direction of ['down','right','up','left','right','up','right','down']) {
    await game.getByRole('button',{name:`Slide ${direction}`,exact:true}).click();
  }
  await expect(game.getByRole('status')).toContainText('Delivery complete!');
  await game.getByRole('button',{name:'Another puzzle'}).click();
  await page.getByRole('button',{name:'Play a movement puzzle',exact:true}).click();
  await expect(page.getByRole('region',{name:'Switchback puzzle'}).getByRole('heading',{name:'Switchback Crossing'})).toBeVisible();
  await page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
  await page.getByRole('button',{name:'Play a movement puzzle',exact:true}).click();
  await expect(page.getByRole('region',{name:'Echo puzzle'}).getByRole('heading',{name:'Echo Alley'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
});

test('New puzzle can open a generated movement puzzle directly in the workspace',async ({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.route(/\/api\/(session|state)$/,async route=>{
    const response = await route.fetch();
    await route.fulfill({response,json:{...await response.json(),mode:'live'}});
  });
  await page.route('**/api/next-generated',route=>route.fulfill({json:{
    status:'verified',summary:'Blind solver verified this layout.',steps:[],
    drift:{title:'Generated Echo',variant:'echo',rows:['#########','#S.aA...#','###.###.#','#b..B..E#','#########']},
  }}));
  await page.goto('/');
  await page.getByRole('button',{name:'New puzzle',exact:true}).click();
  const game = page.getByRole('region',{name:'Echo puzzle'});
  await expect(game.getByRole('heading',{name:'Generated Echo'})).toBeFocused();
  await expect(game.getByRole('button',{name:'Move right',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'The Token Press'})).toBeHidden();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const rink = game.getByRole('img');
  await page.keyboard.press('ArrowRight');
  await expect(rink).toHaveAccessibleName(/column 3, row 2.*controls normal/);
  await game.getByRole('button',{name:'Move right',exact:true}).click();
  await expect(rink).toHaveAccessibleName(/column 4, row 2.*controls reversed/);
  await game.getByRole('button',{name:'Left arrow moves right'}).click();
  await expect(rink).toHaveAccessibleName(/column 5, row 2/);
  await page.keyboard.press('ArrowRight');
  await expect(rink).toHaveAccessibleName(/column 4, row 2/);
  for (const key of ['ArrowDown','ArrowDown','ArrowRight','ArrowRight']) await page.keyboard.press(key);
  await expect(rink).toHaveAccessibleName(/column 2, row 4.*controls normal/);
  await page.keyboard.press('ArrowRight');
  await expect(rink).toHaveAccessibleName(/column 3, row 4/);
  await game.getByRole('button',{name:'Move left',exact:true}).click();
  await expect(rink).toHaveAccessibleName(/column 2, row 4/);
});
