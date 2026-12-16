import {expect,test} from '@playwright/test';
import type {Page} from '@playwright/test';

// WCAG 2.2 AA audit: text 4.5:1 (3:1 for large text and disabled controls), placeholders 4.5:1,
// control outlines and focus rings 3:1. Resolves real colours through a canvas so oklch() tokens work.
const AUDIT = String.raw`(() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', {willReadFrequently: true});
  const cache = new Map();
  const rgba = (css) => {
    if (cache.has(css)) return cache.get(css);
    cx.clearRect(0,0,1,1); cx.fillStyle = '#000'; cx.fillStyle = css; cx.fillRect(0,0,1,1);
    const d = cx.getImageData(0,0,1,1).data;
    const a = d[3] / 255;
    // un-premultiply
    const r = a ? [d[0],d[1],d[2]] : [0,0,0];
    const out = {r:r[0], g:r[1], b:r[2], a};
    cache.set(css, out); return out;
  };
  const over = (top, bot) => { // top rgba over opaque bot
    const a = top.a; return {r: top.r*a + bot.r*(1-a), g: top.g*a + bot.g*(1-a), b: top.b*a + bot.b*(1-a), a: 1};
  };
  const lin = (v) => { v /= 255; return v <= .03928 ? v/12.92 : Math.pow((v+.055)/1.055, 2.4); };
  const lum = (c) => .2126*lin(c.r) + .7152*lin(c.g) + .0722*lin(c.b);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x,y)+.05)/(Math.min(x,y)+.05); };
  const hex = (c) => '#' + [c.r,c.g,c.b].map(v => Math.round(v).toString(16).padStart(2,'0')).join('');
  const sel = (el) => {
    const parts = []; let e = el;
    for (let i = 0; e && e.nodeType === 1 && i < 3; i++, e = e.parentElement) {
      let s = e.tagName.toLowerCase();
      if (e.id) s += '#' + e.id;
      else if (typeof e.className === 'string' && e.className.trim()) s += '.' + e.className.trim().split(/\s+/).slice(0,2).join('.');
      parts.unshift(s);
    }
    return parts.join(' > ');
  };
  // background behind element: returns opaque rgba or null (unknown)
  const bgOf = (el) => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;
      const c = rgba(cs.backgroundColor);
      if (c.a > 0) { layers.push(c); if (c.a >= .999) break; }
    }
    let base = {r:255,g:255,b:255,a:1};
    if (!(layers.length && layers[layers.length-1].a >= .999)) { const rc = rgba(getComputedStyle(document.documentElement).backgroundColor); base = rc.a ? over(rc, base) : base; }
    for (let i = layers.length-1; i >= 0; i--) base = over(layers[i], base);
    return base;
  };
  const opacityOf = (el) => { let o = 1; for (let e = el; e; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity); return o; };
  const visible = (el) => {
    if (!el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (e.hidden || e.inert) return false;
    }
    return true;
  };
  const isLarge = (cs) => { const px = parseFloat(cs.fontSize), w = +cs.fontWeight || 400; return px >= 24 || (px >= 18.66 && w >= 700); };
  const fails = [], warns = []; let checked = 0, skipped = 0;
  const pairCheck = (el, text, fgCss, bg, need, kind) => {
    if (!bg) { skipped++; return; }
    let fg = rgba(fgCss);
    const op = opacityOf(el);
    if (fg.a < 1 || op < 1) fg = over({...fg, a: fg.a*op}, bg);
    else fg = {...fg, a:1};
    const r = ratio(fg, bg); checked++;
    if (r < need) fails.push({kind, sel: sel(el), text: text.slice(0,50), ratio: +r.toFixed(2), need, fg: hex(fg), bg: hex(bg)});
  };
  // text nodes
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let n; (n = tw.nextNode());) {
    const t = n.nodeValue.trim(); if (!t) continue;
    const el = n.parentElement; if (!el || seen.has(el)) continue;
    if (el.closest('canvas,script,style,noscript,svg,option')) continue;
    if (!visible(el)) continue;
    seen.add(el);
    const cs = getComputedStyle(el);
    const disabled = !!el.closest(':disabled,[aria-disabled="true"]');
    const need = disabled ? 3 : (isLarge(cs) ? 3 : 4.5);
    pairCheck(el, t, cs.color, bgOf(el), need, disabled ? 'text(disabled)' : 'text');
  }
  // form values / placeholders
  for (const el of document.querySelectorAll('input,textarea,select')) {
    if (!visible(el)) continue;
    const cs = getComputedStyle(el);
    const bg = bgOf(el);
    if (el.matches('input:not([type=checkbox]):not([type=radio]),textarea,select')) pairCheck(el, el.value || el.tagName, cs.color, bg, el.disabled ? 3 : 4.5, 'field text');
    if (el.placeholder && !el.value) pairCheck(el, 'placeholder: ' + el.placeholder, getComputedStyle(el, '::placeholder').color, bg, 4.5, 'placeholder');
  }
  // control boundaries and svg/icon colour
  for (const el of document.querySelectorAll('input:not([type=checkbox]):not([type=radio]),textarea,select,button')) {
    if (!visible(el)) continue;
    const cs = getComputedStyle(el);
    const bw = parseFloat(cs.borderTopWidth);
    const own = bgOf(el);
    const par = el.parentElement ? bgOf(el.parentElement) : null;
    if (!par || !own) continue;
    const isField = !el.matches('button');
    const hasBorder = bw > 0 && rgba(cs.borderTopColor).a > 0;
    if (hasBorder) {
      const r = ratio({...rgba(cs.borderTopColor),a:1}, par);
      if (r >= 3) continue;
    }
    // no usable border: ok when fill contrasts with surroundings, or when button is a text-only quiet button
    const fill = ratio(own, par);
    if (fill >= 3) continue;
    const bg0 = rgba(getComputedStyle(el).backgroundColor).a > 0;
    if (!isField && !hasBorder && !bg0) continue;  // text-only button
    if (!isField && !hasBorder && fill < 3 && bg0) { /* filled low-contrast chip: relies on label */ continue; }
    if (el.disabled) continue;
    fails.push({kind:'boundary', sel: sel(el), text: (el.getAttribute('aria-label')||el.textContent||el.tagName).trim().slice(0,40), ratio: hasBorder ? +ratio({...rgba(cs.borderTopColor),a:1}, par).toFixed(2) : +fill.toFixed(2), need:3, fg: hasBorder ? hex(rgba(cs.borderTopColor)) : hex(own), bg: hex(par)});
  }
  // focus ring colour
  const focusables = [...document.querySelectorAll('button,a[href],input,select,textarea,summary,[tabindex]:not([tabindex="-1"])')].filter(visible);
  const ringSeen = new Set();
  for (const el of focusables) {
    const bg = bgOf(el); if (!bg) continue;
    try { el.focus({focusVisible: true}); } catch { el.focus(); }
    const cs = getComputedStyle(el);
    if (document.activeElement === el && el.matches(':focus-visible') && parseFloat(cs.outlineWidth) > 0 && cs.outlineStyle !== 'none') {
      const off = parseFloat(cs.outlineOffset) || 0;
      const surround = off >= 0 && el.parentElement ? (bgOf(el.parentElement) || bg) : bg;
      const key = cs.outlineColor + '|' + hex(surround);
      const r = ratio({...rgba(cs.outlineColor),a:1}, surround); checked++;
      if (r < 3 && !ringSeen.has(key)) { ringSeen.add(key); fails.push({kind:'focus ring', sel: sel(el), text:(el.getAttribute('aria-label')||el.textContent||'').trim().slice(0,30), ratio:+r.toFixed(2), need:3, fg:hex(rgba(cs.outlineColor)), bg:hex(surround)}); }
    } else if (document.activeElement === el && el.matches(':focus-visible')) {
      const k = 'noring|' + sel(el); if (!ringSeen.has(k)) { ringSeen.add(k); fails.push({kind:'no focus ring', sel: sel(el), text:(el.textContent||'').trim().slice(0,30), ratio:0, need:3, fg:'-', bg:'-'}); }
    }
    el.blur();
  }
  return {fails, checked};
})()`;
type Fail = {kind:string; sel:string; text:string; ratio:number; need:number; fg:string; bg:string};

async function audit(page:Page, view:string) {
  await page.addStyleTag({content:'*,*::before,*::after{transition:none!important;animation:none!important}'}); // read settled colours, not mid-animation ones
  await page.waitForTimeout(100);
  const result = await page.evaluate(AUDIT) as {fails:Fail[]; checked:number};
  expect(result.checked, `${view}: audit looked at something`).toBeGreaterThan(10);
  expect(result.fails.map(f => `${view} [${f.kind}] ${f.sel} "${f.text}" ${f.ratio}:${f.need} ${f.fg} on ${f.bg}`), `${view} contrast`).toEqual([]);
}

const clue = (digits:string, inPlace:number, present:number) => ({digits, inPlace, present});
async function live(page:Page) {
  await page.route(/\/api\/(session|state)$/, async route => {
    const response = await route.fetch();
    await route.fulfill({response, json:{...await response.json(), mode:'live'}});
  });
}
const create = (page:Page) => page.getByRole('button',{name:'Create a puzzle',exact:true}).click();
const studio = (page:Page) => page.getByRole('region',{name:'Challenge board'});

for (const viewport of [{width:1440,height:900},{width:390,height:844}]) {
  test.describe(`contrast at ${viewport.width}px`, () => {
    test.use({viewport});

    test('workbench, dialogs and Create panel tabs', async ({page}) => {
      await page.goto('/');
      await expect(page.getByRole('heading',{level:1})).toBeVisible();
      await audit(page, 'workbench');
      for (const name of ['Journal','Settings','Puzzle map']) {
        await page.getByRole('button',{name,exact:true}).click();
        await expect(page.getByRole('dialog',{name})).toBeVisible();
        await audit(page, name);
        await page.keyboard.press('Escape');
      }
      await create(page);
      await audit(page, 'create');
      await studio(page).getByText('Bring your own',{exact:true}).click();
      await audit(page, 'bring your own');
      await studio(page).getByRole('button',{name:'Brain teaser',exact:true}).click();
      await audit(page, 'teaser');
      await studio(page).getByRole('button',{name:'Write your own'}).click();
      await audit(page, 'teaser placeholder');
      await studio(page).getByRole('button',{name:'Load a machine (advanced)',exact:true}).click();
      await audit(page, 'machine');
      await studio(page).getByRole('button',{name:'Design an idea',exact:true}).click();
      await audit(page, 'idea');
    });

    test('Mini Sudoku and movement puzzle', async ({page}) => {
      await page.goto('/');
      await create(page);
      await page.getByRole('button',{name:/mini Sudoku/i}).click();
      await expect(page.getByRole('region',{name:'Number grid puzzle'})).toBeVisible();
      await audit(page, 'sudoku');
      await page.goto('/');
      await create(page);
      await page.getByRole('button',{name:'Play a movement puzzle'}).click();
      await expect(page.locator('.drift-rink')).toBeVisible();
      await audit(page, 'movement');
      await page.locator('.drift-pad button').first().click();
      await audit(page, 'movement after move');
    });

    for (const [generate, region] of [['Generate logic riddle','Logic riddle'],['Generate truth and lies riddle','Truth and lies riddle']]) {
      test(region, async ({page}) => {
        await page.goto('/');
        await create(page);
        await page.getByRole('button',{name:generate}).click();
        const board = page.getByRole('region',{name:region});
        await expect(board).toBeVisible();
        await audit(page, region);
        await board.getByRole('button',{name:'Get a hint'}).click();
        await audit(page, `${region} after hint`);
      });
    }

    test('code board on the dark fill, with a trial stage', async ({page}) => {
      await live(page);
      const base = {status:'verified', summary:'Verified.', steps:[]};
      const clues = [clue('12345',1,3), clue('93172',0,3), clue('48210',2,2)];
      await page.route('**/api/code-board', route => route.fulfill({json:{...base, board:{id:'lh',title:'The Lighthouse Ledger',difficulty:'master',stage:1,clues}}}));
      await page.route('**/api/linked-board', route => route.fulfill({json:{...base, trial:{stage:2,total:3}, board:{id:'lk',title:'Twin Locks',difficulty:'impossible',stage:2,clues}}}));
      await page.route('**/api/code-hint', route => route.fulfill({json:{step:{clue:clues[1],before:30240,remaining:6400},used:1}}));
      await page.route('**/api/code-guess', route => route.fulfill({json:{matched:false,inPlace:1,present:2,remaining:5000}}));
      await page.goto('/');
      await create(page);
      await studio(page).getByRole('button',{name:'Generate code puzzle'}).click();
      await expect(studio(page).getByRole('heading',{name:'The Lighthouse Ledger'})).toBeVisible();
      await expect(studio(page).getByText(/Lock 1 of 2/)).toBeVisible();
      await audit(page, 'code board');
      await studio(page).getByRole('button',{name:'Get a hint',exact:true}).click();
      await expect(studio(page).getByText('6,400 remain')).toBeVisible();
      await audit(page, 'code board hint');
      await page.goto('/');
      await create(page);
      await studio(page).getByRole('button',{name:'Generate linked locks'}).click();
      await expect(studio(page).getByRole('heading',{name:'Twin Locks'})).toBeVisible();
      await audit(page, 'trial code board');
    });

    test('completed teaser and assembly board', async ({page}) => {
      await live(page);
      const pieces = ['Parallax','Astrolabe','Nadir','Quadrant','Zenith','Meridian'].map((label,index) => ({id:`tile${index+1}`,label}));
      await page.route('**/api/assembly-board', route => route.fulfill({json:{status:'verified',summary:'Verified.',steps:[],assembly:{id:'obs',title:'Test Observatory',difficulty:'hard',columns:3,pieces,clues:['Meridian is in a row above Parallax.']}}}));
      await page.goto('/');
      await create(page);
      await studio(page).getByText('Bring your own',{exact:true}).click();
      await studio(page).getByRole('button',{name:'Brain teaser',exact:true}).click();
      await studio(page).getByLabel('Your candidate').fill('4271');
      await studio(page).getByRole('button',{name:'Check answer'}).click();
      await expect(studio(page).getByRole('region',{name:'Puzzle complete!'})).toBeVisible();
      await audit(page, 'puzzle complete');
      await page.goto('/');
      await create(page);
      await page.getByRole('button',{name:'Generate assembly puzzle'}).click();
      const board = page.getByRole('region',{name:'Assembly puzzle'});
      await board.getByRole('button',{name:'Parallax',exact:true}).click();
      await board.getByRole('button',{name:'Position 1: empty',exact:true}).click();
      await audit(page, 'assembly');
    });
  });
}
