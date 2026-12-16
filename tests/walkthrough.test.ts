import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createAssembly} from '../server/assembly.ts';
import {MAX_STEPS} from '../server/walkthrough.ts';
import {liarsBank} from '../server/liars-bank.ts';
import {solveLiars} from '../server/liars.ts';
import type {LiarsEntry,LiarsPuzzle,LiarsStatement} from '../server/liars.ts';
import {logicBank} from '../server/logic-bank.ts';
import {holds,indexValues,RULE_TYPES,solveLogic} from '../server/logic.ts';
import type {LogicPuzzle,LogicRule} from '../server/logic.ts';
import {ModelBudget,ModelPool} from '../server/model.ts';
import type {ModelRequest,ModelResponse,ModelTransport} from '../server/model.ts';
import {buildAssemblyWalkthrough,buildLiarsWalkthrough,buildLogicWalkthrough} from '../server/walkthrough.ts';
import type {Walkthrough} from '../shared/walkthrough.ts';
import {beforeEach} from 'node:test';
import {processRecent} from '../server/variety.ts';
import {assemblySeams} from '../server/assembly.ts';
import {codeSeams} from '../server/deduction.ts';
import {driftSeams} from '../server/drift.ts';

// The server draws secret codes, tile orders and drift seeds itself. These tests need known secrets.
beforeEach(() => {
  processRecent.clear();
  codeSeams.pickAnswer = () => '01234';
  assemblySeams.pickOrder = () => [5,1,3,0,4,2];
  driftSeams.pickSeed = () => '42';
});


function mulberry(seed:number) {
  let a = seed;
  return () => {a |= 0;a = a + 0x6D2B79F5 | 0;let t = Math.imul(a ^ a >>> 15,1 | a);t = t + Math.imul(t ^ t >>> 7,61 | t) ^ t;return ((t ^ t >>> 14) >>> 0) / 4294967296;};
}

/** Text and structure rules every walkthrough must obey. */
function checkShape(w:Walkthrough,label:string) {
  assert.ok(w.steps.length >= 2 && w.steps.length <= MAX_STEPS,`${label}: step count ${w.steps.length}`);
  assert.equal(w.steps.at(-1)!.kind,'done',label);
  assert.ok(w.intuition.length >= 4 && w.intuition.length <= 6,`${label}: intuition length`);
  w.intuition.forEach(b => assert.ok(typeof b === 'string' && b.trim().length > 10,`${label}: empty intuition bullet`));
  w.steps.forEach((step,i) => {
    assert.ok(step.title.trim() && step.summary.trim(),`${label} step ${i}: title/summary`);
    if (step.kind !== 'done') {
      assert.ok(step.plain.trim().length > 0,`${label} step ${i}: plain`);
      assert.ok(step.reasoning.length >= 2 && step.reasoning.every(l => l.trim()),`${label} step ${i}: reasoning ${step.reasoning.length}`);
      if (step.kind === 'deduce') assert.ok(step.reasoning.length >= 3,`${label} step ${i}: deduce needs 3+ lines`);
    }
    (step.dependsOn ?? []).forEach(d => assert.ok(Number.isInteger(d) && d >= 0 && d < i,`${label} step ${i}: dependsOn ${d}`));
  });
  const text = JSON.stringify(w);
  assert.ok(!text.includes('"rule"') && !text.includes('"solution"') && !text.includes('"t":"') && !text.includes('[object') && !text.includes('undefined'),`${label}: leaked or malformed text`);
}

const sameSet = (a:number[],b:number[]) => a.length === b.length && a.every((x,i) => x === b[i]);

function checkLogic(puzzle:LogicPuzzle,difficulty:'hard'|'expert',label:string) {
  const w = buildLogicWalkthrough(puzzle,difficulty);
  checkShape(w,label);
  const n = puzzle.categories[0]!.values.length;
  const sol = puzzle.categories.map((_,c) => {const out = new Array<number>(n).fill(-1);puzzle.solution[c]!.forEach((value,pos) => {out[value!] = pos;});return out;});
  const rules = puzzle.clues.map(c => c.rule);
  const full = puzzle.categories.map(c => c.values.map(() => Array.from({length:n},(_,p) => p)));
  let prev = full;
  const stack:{c:number;v:number;p:number}[] = [];
  const pinRules = () => stack.map(({c,v,p}):LogicRule => ({t:'at',a:puzzle.categories[c]!.values[v]!,pos:p + 1}));
  w.steps.forEach((step,i) => {
    assert.equal(step.state.kind,'logic');
    const now = (step.state as {possible:number[][][]}).possible;
    now.forEach(row => row.forEach(set => assert.ok(set.length > 0,`${label} step ${i}: empty candidate set`)));
    if (step.kind === 'assume') {
      const cells:{c:number;v:number;p:number}[] = [];
      now.forEach((row,c) => row.forEach((set,v) => {if (set.length === 1 && prev[c]![v]!.length > 1) cells.push({c,v,p:set[0]!});}));
      assert.equal(cells.length,1,`${label} step ${i}: assume restricts exactly one cell`);
      stack.push(cells[0]!);
    } else if (step.kind === 'contradiction') {
      assert.ok(stack.length > 0,`${label} step ${i}: contradiction without assumption`);
      // The refuted assumption (together with the ones still open) must have no solution at all.
      assert.equal(solveLogic(puzzle.categories,[...rules,...pinRules()],2).length,0,`${label} step ${i}: assumption is not really contradictory`);
      const last = stack.pop()!;
      assert.ok(!now[last.c]![last.v]!.includes(last.p),`${label} step ${i}: refuted candidate still present`);
    } else if (step.kind === 'deduce') {
      let removed = 0;
      now.forEach((row,c) => row.forEach((set,v) => {
        assert.ok(set.every(p => prev[c]![v]!.includes(p)),`${label} step ${i}: candidates must only shrink`);
        removed += prev[c]![v]!.length - set.length;
        if (stack.length === 0) prev[c]![v]!.filter(p => !set.includes(p)).forEach(p => {
          // Independent brute force: forcing a removed candidate must leave no solution.
          assert.equal(solveLogic(puzzle.categories,[...rules,{t:'at',a:puzzle.categories[c]!.values[v]!,pos:p + 1}],1).length,0,`${label} step ${i}: removed a possible candidate`);
        });
      }));
      assert.ok(removed >= 1,`${label} step ${i}: deduce step removed nothing`);
    }
    if (stack.every(a => sol[a.c]![a.v] === a.p)) {
      now.forEach((row,c) => row.forEach((set,v) => assert.ok(set.includes(sol[c]![v]!),`${label} step ${i}: removed the real position`)));
    }
    prev = now;
  });
  assert.equal(stack.length,0,`${label}: unclosed what-if`);
  const done = (w.steps.at(-1)!.state as {possible:number[][][]}).possible;
  done.forEach((row,c) => row.forEach((set,v) => assert.ok(sameSet(set,[sol[c]![v]!]),`${label}: final state is not the solution`)));
  return w;
}

test('every bank logic riddle has a sound, traceable walkthrough that ends at the unique solution', () => {
  assert.ok(logicBank.length >= 3);
  for (const {puzzle,difficulty} of logicBank) checkLogic(puzzle,difficulty,puzzle.title);
});

function randomLogic(seed:number):LogicPuzzle {
  const rand = mulberry(seed);
  const base = logicBank[Math.floor(rand() * logicBank.length)]!.puzzle;
  const n = base.categories[0]!.values.length;
  const solution = base.categories.map(() => {
    const perm = Array.from({length:n},(_,i) => i);
    for (let i = n - 1;i > 0;i--) {const j = Math.floor(rand() * (i + 1));[perm[i],perm[j]] = [perm[j]!,perm[i]!];}
    return perm;
  });
  const categories = base.categories;
  const index = indexValues(categories);
  const placement = solution.map(row => {const out = new Array<number>(n).fill(-1);row.forEach((value,pos) => {out[value] = pos;});return out;});
  const all = categories.flatMap(c => c.values);
  const catOf = (name:string) => index.get(name.toLowerCase())![0];
  const clues:{text:string;rule:LogicRule}[] = [];
  for (let tries = 0;tries < 600 && solveLogic(categories,clues.map(c => c.rule),2).length !== 1;tries++) {
    const t = RULE_TYPES[Math.floor(rand() * RULE_TYPES.length)]!;
    const pickItem = () => all[Math.floor(rand() * all.length)]!;
    const a = pickItem(), b = pickItem(), c = pickItem();
    const rule:LogicRule = {t,a};
    if (!['at','notAt','end'].includes(t)) rule.b = b;
    if (t === 'either' || t === 'between') rule.c = c;
    if (t === 'at' || t === 'notAt') rule.pos = 1 + Math.floor(rand() * n);
    const names = [rule.a,rule.b,rule.c].filter((x):x is string => x !== undefined);
    if (new Set(names).size !== names.length) continue;
    if ((t === 'same' || t === 'differ') && catOf(a) === catOf(b)) continue;
    if (t === 'either' && (catOf(a) === catOf(b) || catOf(a) === catOf(c))) continue;
    if (!holds(rule,index,placement,n)) continue;
    clues.push({text:`Random clue ${clues.length + 1} (${t}) about ${names.join(' and ')}.`,rule});
  }
  assert.equal(solveLogic(categories,clues.map(c => c.rule),2).length,1);
  return {...base,solution,clues};
}

test('walkthroughs are sound for 20 random logic puzzles built from random valid clue sets', () => {
  for (let seed = 1;seed <= 20;seed++) checkLogic(randomLogic(seed),'expert',`random logic ${seed}`);
});

function checkLiars(puzzle:LiarsPuzzle,label:string) {
  const w = buildLiarsWalkthrough(puzzle);
  checkShape(w,label);
  const all = solveLiars(puzzle.people,puzzle.statements,1 << puzzle.people.length);
  assert.equal(all.length,1,`${label}: unique solution`);
  const stack:{p:number;v:number}[] = [];
  const consistent = () => all.filter(a => stack.every(({p,v}) => a[p] === (v === 1)));
  w.steps.forEach((step,i) => {
    assert.equal(step.state.kind,'liars');
    const {states,assumed} = step.state as {states:number[];assumed:number[]};
    if (step.kind === 'assume') {
      const p = assumed.at(-1)!;
      assert.equal(states[p],1,`${label} step ${i}: assumes truth first`);
      stack.push({p,v:states[p]!});
    } else if (step.kind === 'contradiction') {
      assert.ok(stack.length > 0,`${label} step ${i}`);
      assert.equal(consistent().length,0,`${label} step ${i}: assumption has a consistent completion`);
      const last = stack.pop()!;
      assert.equal(states[last.p],1 - last.v,`${label} step ${i}: opposite type concluded`);
    }
    if (stack.every(({p,v}) => puzzle.solution[p] === (v === 1))) {
      states.forEach((v,p) => assert.ok(v === -1 || v === (puzzle.solution[p] ? 1 : 0),`${label} step ${i}: contradicts the real answer`));
    }
    // Every decided person must be consistent with at least one full assignment given the open assumptions.
    if (step.kind !== 'contradiction' || stack.length === 0) {
      const live = consistent().filter(a => states.every((v,p) => v === -1 || a[p] === (v === 1)));
      if (stack.length === 0) assert.ok(live.length > 0,`${label} step ${i}: no consistent completion`);
    }
  });
  const final = (w.steps.at(-1)!.state as {states:number[]}).states;
  assert.deepEqual(final,puzzle.solution.map(v => v ? 1 : 0),`${label}: final assignment`);
  return w;
}

test('every bank truth-and-lies riddle has a sound walkthrough that ends at the unique solution', () => {
  assert.ok(liarsBank.length >= 3);
  for (const {puzzle} of liarsBank) checkLiars(puzzle,puzzle.title);
});

function randomLiars(seed:number):LiarsPuzzle {
  const rand = mulberry(seed * 7919);
  const names = ['Ana','Ben','Cy','Dee','Eli','Fay'];
  for (let attempt = 0;attempt < 3000;attempt++) {
    const n = 4 + Math.floor(rand() * 2);
    const people = names.slice(0,n);
    const solution = people.map(() => rand() < 0.5);
    if (solution.every(Boolean) || !solution.some(Boolean)) continue;
    const pick = (not:string) => {let x = people[Math.floor(rand() * n)]!;while (x === not) x = people[Math.floor(rand() * n)]!;return x;};
    const entries:LiarsEntry[] = [];
    let ok = true;
    for (const [i,speaker] of people.entries()) {
      let rule:LiarsStatement|undefined;
      for (let t = 0;t < 60 && !rule;t++) {
        const kind = rand() < 0.5 ? 'truth' : 'lie' as const;
        const a = pick(speaker), b = pick(a);
        const candidates:LiarsStatement[] = [
          {t:'is',target:a,kind},{t:'same',a,b},{t:'differ',a,b},{t:'count',op:(['exactly','atLeast','atMost'] as const)[Math.floor(rand() * 3)]!,n:Math.floor(rand() * (n + 1)),kind},
          {t:'anyOf',names:[a,b],kind},{t:'allOf',names:[a,b],kind},{t:'exactlyOne',a,b,kind},{t:'ifThen',a,b},
        ];
        const cand = candidates[Math.floor(rand() * candidates.length)]!;
        const probe:LiarsEntry = {speaker,text:'x',rule:cand};
        if (solveLiars(people,[probe],1 << n).some(s => JSON.stringify(s) === JSON.stringify(solution))) rule = cand;
      }
      if (!rule) {ok = false;break;}
      entries.push({speaker,text:`Statement ${i + 1} by ${speaker}.`,rule});
    }
    if (!ok) continue;
    const found = solveLiars(people,entries,2);
    if (found.length === 1 && JSON.stringify(found[0]) === JSON.stringify(solution)) {
      return {title:`Random ${seed}`,story:'A random island.',truthLabel:'Knight',lieLabel:'Knave',people,solution,statements:entries};
    }
  }
  throw new Error('no random liars puzzle');
}

test('walkthroughs are sound for 20 random truth-and-lies puzzles', () => {
  for (let seed = 1;seed <= 20;seed++) checkLiars(randomLiars(seed),`random liars ${seed}`);
});

test('assembly walkthrough shrinks the arrangements clue by clue and ends at the unique layout', async () => {
  const expected = ['tile6','tile2','tile4','tile1','tile5','tile3'];
  const transport:ModelTransport = {
    model:'stub',
    async complete(request:ModelRequest):Promise<ModelResponse> {
      if (!request.tools) return {message:{role:'assistant',content:JSON.stringify({title:'Walk gallery',labels:['Sun','Cloud','Moon','Peak','Lake','Star'],order:[6,2,4,1,5,3]})}};
      const observed = request.messages.findLast(m => m.role === 'tool');
      if (!observed) {
        const view = JSON.parse(request.messages[1]!.content ?? '{}') as {clues:string[]};
        return {message:{role:'assistant',content:null,tool_calls:[{id:'a',type:'function',function:{name:'apply_clues',arguments:JSON.stringify({clues:view.clues.map((_,i) => i + 1)})}}]}};
      }
      const arrangements = (JSON.parse(observed.content ?? '{}') as {arrangements:string[][]}).arrangements;
      return {message:{role:'assistant',content:null,tool_calls:[{id:'b',type:'function',function:{name:'submit_order',arguments:JSON.stringify({order:arrangements[0]})}}]}};
    },
  };
  const budget = new ModelBudget({maxCalls:20,timeoutMs:10_000});
  const made = await createAssembly({transport,pool:new ModelPool(),budget},'expert');
  budget.dispose();
  assert.ok(made.board && made.solution && made.rules);
  assert.deepEqual(made.solution,expected);
  const w = buildAssemblyWalkthrough(made.board,made.solution,made.rules);
  checkShape(w,'assembly');
  let prev = 721;
  w.steps.forEach((step,i) => {
    const state = step.state as {slots:(string|null)[];remaining:number};
    assert.ok(state.remaining < prev || step.kind === 'done',`assembly step ${i}: arrangements must shrink`);
    state.slots.forEach((id,s) => assert.ok(id === null || id === expected[s],`assembly step ${i}: certain tile is wrong`));
    if (step.kind === 'deduce') assert.match(step.summary,/Clue \d+ leaves \d+ arrangement/);
    prev = state.remaining;
  });
  assert.deepEqual((w.steps.at(-1)!.state as {slots:string[]}).slots,expected);
  assert.equal((w.steps.at(-1)!.state as {remaining:number}).remaining,1);
});

test('walkthroughs are deterministic and give plain and precise phrasings that differ', () => {
  const puzzle = logicBank[0]!.puzzle;
  assert.deepEqual(buildLogicWalkthrough(puzzle,'hard'),buildLogicWalkthrough(puzzle,'hard'));
  const w = buildLogicWalkthrough(puzzle,'hard');
  w.steps.filter(s => s.kind !== 'done').forEach(s => assert.notEqual(s.plain,s.reasoning.join(' ')));
});

test('the truth-and-lies intuition names the person the walkthrough actually assumed', () => {
  for (const {puzzle} of liarsBank) {
    const walk = buildLiarsWalkthrough(puzzle);
    const assumed = walk.steps.find(step => step.kind === 'assume')?.title.replace(/^Assume /,'');
    if (assumed) assert.ok(walk.intuition.some(line => line.includes(assumed)),`${puzzle.title}: intuition should mention "${assumed}"`);
  }
});
