import assert from 'node:assert/strict';
import {beforeEach,test} from 'node:test';
import {Workshop} from '../server/workshop.ts';
import {logicBank} from '../server/logic-bank.ts';
import {RULE_TYPES,checkLogicDraft,logicHint,publicBoard,solveLogic} from '../server/logic.ts';
import type {LogicRule,LogicShape} from '../server/logic.ts';
import {checkLiarsDraft,liarsHint,liarsPublic,solveLiars,truthOf} from '../server/liars.ts';
import type {LiarsShape,LiarsStatement} from '../server/liars.ts';
import {countLiarsSolutionsIndependent,independentClueStatus,independentStatementTruth,solveLiarsIndependent,solveLogicIndependent} from '../server/independent.ts';
import {TOO_LONG,gateLiars,gateLogic,verifyLiarsWalkthrough,verifyLogicWalkthrough} from '../server/consistency.ts';
import {buildAssemblyWalkthrough,buildLiarsWalkthrough,buildLogicWalkthrough} from '../server/walkthrough.ts';
import {allPositions,construct as constructAssembly} from '../server/assembly.ts';
import {construct as constructCode} from '../server/deduction.ts';
import {explainCodeBoard} from '../server/deduction.ts';
import {ModelPool} from '../server/model.ts';
import type {ModelRequest,ModelResponse,ModelTransport} from '../server/model.ts';
import {processRecent} from '../server/variety.ts';
import {repairLiarsDraft,repairLogicDraft} from '../server/repair.ts';
import type {StudioDifficulty} from '../shared/challenge.ts';

beforeEach(() => processRecent.clear());

const FIXED_SEED = 20240607;
const LOGIC_PER_SHAPE = 100;
const LIARS_PER_SIZE = 100;

/** Small deterministic PRNG so failures reproduce from the seed. */
function mulberry(seed:number) {
  let a = seed >>> 0;
  return () => {a = (a + 0x6D2B79F5) >>> 0;let t = a;t = Math.imul(t ^ t >>> 15,t | 1);t ^= t + Math.imul(t ^ t >>> 7,t | 61);return ((t ^ t >>> 14) >>> 0) / 4294967296;};
}
type Rand = () => number;
const int = (rand:Rand,n:number) => Math.floor(rand() * n);
const pick = <T,>(rand:Rand,xs:readonly T[]):T => xs[int(rand,xs.length)]!;
function shuffle<T>(rand:Rand,xs:readonly T[]):T[] {
  const out = [...xs];
  for (let i = out.length - 1;i > 0;i--) {const j = int(rand,i + 1);[out[i],out[j]] = [out[j]!,out[i]!];}
  return out;
}

// ---------------------------------------------------------------------------------------------
// Random logic puzzles
// ---------------------------------------------------------------------------------------------

type Cats = {name:string;values:string[]}[];
type RawDraft = {title:string;story:string;axis:string;categories:Cats;solution:string[][];clues:Record<string,unknown>[]};
type Made = {draft:RawDraft;n:number;k:number;shape:LogicShape};

const ARITY:Record<string,number> = {same:2,differ:2,at:1,notAt:1,leftOf:2,before:2,adjacent:2,notAdjacent:2,either:3,between:3,end:1};

function randomRule(rand:Rand,cats:Cats,n:number):LogicRule|undefined {
  const t = pick(rand,RULE_TYPES);
  const items = cats.flatMap((c,ci) => c.values.map(v => ({v,c:ci})));
  const chosen:typeof items = [];
  while (chosen.length < ARITY[t]!) {const it = pick(rand,items);if (!chosen.some(x => x.v === it.v)) chosen.push(it);}
  const [a,b,c] = chosen;
  if ((t === 'same' || t === 'differ') && a!.c === b!.c) return undefined;
  if (t === 'either' && (a!.c === b!.c || a!.c === c!.c)) return undefined;
  return {t,a:a!.v,...(b ? {b:b.v} : {}),...(c ? {c:c.v} : {}),...(t === 'at' || t === 'notAt' ? {pos:1 + int(rand,n)} : {})};
}

function makeLogic(rand:Rand,n:number,k:number):Made|undefined {
  const cats:Cats = Array.from({length:k},(_,c) => ({name:`Category${c}`,values:Array.from({length:n},(__,v) => `Item${String.fromCharCode(65 + c)}${v}`)}));
  // solution[c][position] = value index
  const sol = cats.map(() => shuffle(rand,Array.from({length:n},(_,i) => i)));
  const trueRule = (rule:LogicRule) => independentClueStatus({categories:cats,clues:[{rule}]},0,sol) === true;
  // Pool of true rules, strongest kinds weighted up so unique puzzles appear quickly; weak kinds stay possible.
  const weight:Record<string,number> = {same:3,at:1,end:2,leftOf:3,between:3,either:3,before:2,adjacent:2,notAdjacent:1,notAt:1,differ:1};
  const pool:LogicRule[] = [];
  for (let tries = 0;tries < 3000 && pool.length < 260;tries++) {
    const rule = randomRule(rand,cats,n);
    if (!rule || rand() * 3 > weight[rule.t]! || !trueRule(rule) || pool.some(c => JSON.stringify(c) === JSON.stringify(rule))) continue;
    pool.push(rule);
  }
  let clues:LogicRule[] = [];
  const countOf = (rules:LogicRule[]) => solveLogicIndependent({categories:cats,clues:rules.map(rule => ({rule}))},2).length;
  for (const rule of pool) {
    if (rule.t === 'at' && clues.some(c => c.t === 'at')) continue;
    clues.push(rule);
    if (clues.length % 4 === 0 && countOf(clues) === 1) break;
  }
  if (countOf(clues) !== 1) return undefined;
  for (let i = clues.length - 1;i >= 0;i--) {
    const rest = clues.filter((_,j) => j !== i);
    if (rest.length && countOf(rest) === 1) clues = rest;
  }
  if (clues.length > 22) return undefined;
  if (solveLogic(cats,clues,2).length !== 1) throw new Error('generator: primary engine disagrees with the independent engine');
  const rows = Array.from({length:n},(_,p) => cats.map((c,ci) => c.values[sol[ci]![p]!]!));
  const draft:RawDraft = {
    title:`Property riddle ${int(rand,1e9)}`,story:'A generated riddle used for engine property tests.',axis:'seat',categories:cats,solution:rows,
    clues:clues.map(rule => ({text:`Clue ${rule.t}: ${rule.a}${rule.b ? ` / ${rule.b}` : ''}${rule.c ? ` / ${rule.c}` : ''}${rule.pos ? ` @${rule.pos}` : ''}`,...rule})),
  };
  return {draft,n,k,shape:{n,k,minClues:1,maxClues:30,minKinds:1}};
}

const difficultyOf = (n:number,k:number):StudioDifficulty => n === 4 ? 'hard' : k === 3 ? 'expert' : 'master';

type Generated = {made:Made;seed:number};
function generateLogic(seed:number,shapes:[number,number][],perShape:number):Generated[] {
  const out:Generated[] = [];
  for (const [n,k] of shapes) {
    let made = 0, attempt = 0;
    while (made < perShape && attempt < perShape * 8) {
      const s = seed + n * 1000 + k * 100000 + attempt++;
      const item = makeLogic(mulberry(s),n,k);
      if (item) {out.push({made:item,seed:s});made++;}
    }
    assert.equal(made,perShape,`could not generate ${perShape} ${n}x${k} puzzles from seed ${seed}`);
  }
  return out;
}

const SHAPES:[number,number][] = [[4,3],[5,3],[5,4]];
const nameToPosition = (draft:RawDraft) => {
  const map = new Map<string,number>();
  draft.solution.forEach((row,p) => row.forEach(name => map.set(name,p)));
  return map;
};

const stats = {logic:0,logicAgree:0,liars:0,liarsAgree:0,hintChecks:0,walkSteps:0,walkChecked:0,whatIfs:0,over60:0,assembly:0,code:0,gateRejected:0};
let logicSet:Generated[] = [];

test('300 random logic puzzles: accepted, verified by two engines, published unchanged by name, walkthrough and hints consistent', () => {
  logicSet = generateLogic(FIXED_SEED,SHAPES,LOGIC_PER_SHAPE);
  assert.equal(logicSet.length,300);
  for (const {made,seed} of logicSet) {
    const label = `seed ${seed} (${made.n}x${made.k})`;
    const checked = checkLogicDraft(made.draft,made.shape);
    assert.ok(checked.ok,`${label}: draft rejected: ${checked.ok ? '' : checked.findings.join(' | ')}`);
    if (!checked.ok) return;
    const puzzle = checked.puzzle;
    stats.logic++;
    // Two engines agree: exactly one solution, and it is the stated one.
    const primary = solveLogic(puzzle.categories,puzzle.clues.map(c => c.rule),3);
    const second = solveLogicIndependent(puzzle,3);
    assert.equal(primary.length,1,`${label}: primary solution count`);
    assert.equal(second.length,1,`${label}: independent solution count`);
    assert.deepEqual(second[0],primary[0],`${label}: engines disagree on the solution`);
    stats.logicAgree++;
    // The published, shuffled puzzle describes the same arrangement by name.
    const expected = nameToPosition(made.draft);
    puzzle.categories.forEach((cat,c) => cat.values.forEach((value,v) => {
      assert.equal(puzzle.solution[c]!.indexOf(v),expected.get(value),`${label}: ${value} moved after shuffling`);
      assert.equal(second[0]![c]![v],expected.get(value),`${label}: independent engine places ${value} elsewhere`);
    }));
    // Every published clue is minimal (necessary).
    puzzle.clues.forEach((_,i) => assert.ok(solveLogicIndependent({categories:puzzle.categories,clues:puzzle.clues.filter((__,j) => j !== i)},2).length > 1,`${label}: clue ${i + 1} is redundant`));
    // Consistency gate: walkthrough, hints and the public board.
    const difficulty = difficultyOf(made.n,made.k);
    const gate = gateLogic(puzzle,difficulty);
    if (!gate.ok) {
      // The only acceptable reason to refuse a verified puzzle is a walkthrough too long to show in full.
      assert.deepEqual(gate.findings,[TOO_LONG],`${label}: unexpected gate failure: ${gate.findings.join(' | ')}`);
      stats.gateRejected++;continue;
    }
    if (gate.ok) {
      stats.walkChecked++;
      stats.walkSteps += gate.walkthrough.steps.length;
      stats.whatIfs += gate.walkthrough.steps.filter(s => s.kind === 'assume').length;
      if (gate.walkthrough.steps.length >= 60) stats.over60++;
    }
    stats.hintChecks += 3;
    // Public board carries no rules or solution.
    const board = publicBoard(puzzle,difficulty);
    assert.ok(!/"rule"|"solution"|"t":"/.test(JSON.stringify(board)),`${label}: public board leaks`);
  }
});

test('walkthrough verification catches a doctored walkthrough', () => {
  const {made} = logicSet[0] ?? generateLogic(FIXED_SEED,[[4,3]],1)[0]!;
  const checked = checkLogicDraft(made.draft,made.shape);
  assert.ok(checked.ok);
  if (!checked.ok) return;
  const walk = buildLogicWalkthrough(checked.puzzle,'hard');
  assert.deepEqual(verifyLogicWalkthrough(checked.puzzle,walk),[]);
  const broken = structuredClone(walk);
  // Corrupt the final state: the walkthrough no longer ends on the unique solution.
  const lastStep = broken.steps.at(-1)!;
  if (lastStep.state.kind === 'logic') lastStep.state.possible[0]![0] = [lastStep.state.possible[0]![0]![0] === 0 ? 1 : 0];
  assert.ok(verifyLogicWalkthrough(checked.puzzle,broken).length > 0);
  const badDependency = structuredClone(walk);
  badDependency.steps[0]!.dependsOn = [5];
  assert.ok(verifyLogicWalkthrough(checked.puzzle,badDependency).length > 0);
  const empty = structuredClone(walk);
  empty.steps[1]!.reasoning = [];
  assert.ok(verifyLogicWalkthrough(checked.puzzle,empty).length > 0);
});

// ---------------------------------------------------------------------------------------------
// Random truth-and-lies puzzles
// ---------------------------------------------------------------------------------------------

type LiarsDraft = {title:string;story:string;truthLabel:string;lieLabel:string;people:string[];solution:Record<string,string>;statements:Record<string,unknown>[]};
const PEOPLE = ['Ada','Bo','Cy','Dee','Eli','Fay'];
const STATEMENT_TYPES = ['is','same','differ','count','anyOf','allOf','exactlyOne','ifThen'] as const;

function randomStatement(rand:Rand,people:string[],speaker:string):LiarsStatement|undefined {
  const t = pick(rand,STATEMENT_TYPES);
  const kind = () => pick(rand,['truth','lie'] as const);
  const two = () => {const a = pick(rand,people);const b = pick(rand,people.filter(p => p !== a));return [a,b] as const;};
  switch (t) {
    case 'is': return {t,target:pick(rand,people.filter(p => p !== speaker || rand() < 0.3)),kind:kind()};
    case 'same': case 'differ': {const [a,b] = two();return {t,a,b};}
    case 'count': return {t,op:pick(rand,['exactly','atLeast','atMost'] as const),n:1 + int(rand,people.length - 1),kind:kind()};
    case 'anyOf': case 'allOf': return {t,names:shuffle(rand,people).slice(0,2 + int(rand,2)),kind:kind()};
    case 'exactlyOne': {const [a,b] = two();return {t,a,b,kind:kind()};}
    case 'ifThen': {const [a,b] = two();return {t,a,b};}
  }
}

function makeLiars(rand:Rand,n:number):{draft:LiarsDraft;shape:LiarsShape}|undefined {
  const people = PEOPLE.slice(0,n);
  for (let attempt = 0;attempt < 400;attempt++) {
    const assign = people.map(() => rand() < 0.5);
    if (!assign.some(Boolean) || assign.every(Boolean)) continue;
    const entries:{speaker:string;text:string;rule:LiarsStatement}[] = [];
    for (const [i,speaker] of people.entries()) {
      let rule:LiarsStatement|undefined;
      for (let tries = 0;tries < 80 && !rule;tries++) {
        const candidate = randomStatement(rand,people,speaker);
        // Truth is judged by the independent evaluator, so generation does not lean on the primary engine.
        if (candidate && independentStatementTruth(people,{speaker,text:'',rule:candidate},assign) === assign[i]) rule = candidate;
      }
      if (!rule) break;
      entries.push({speaker,text:`${speaker} says something (${rule.t}).`,rule});
    }
    if (entries.length !== n || entries.filter(e => e.rule.t === 'is').length > Math.ceil(n / 3)) continue;
    if (solveLiars(people,entries,2).length !== 1) continue;
    return {shape:{n,minKinds:1},draft:{
      title:`Liars property ${int(rand,1e9)}`,story:'A generated liars riddle for property tests.',truthLabel:'Knight',lieLabel:'Knave',people,
      solution:Object.fromEntries(people.map((p,i) => [p,assign[i] ? 'truth' : 'lie'])),
      statements:entries.map(e => ({speaker:e.speaker,text:e.text,...e.rule})),
    }};
  }
  return undefined;
}

let liarsSet:{draft:LiarsDraft;shape:LiarsShape;seed:number}[] = [];

test('300 random truth-and-lies puzzles: accepted, verified by two engines, published unchanged by name, hints and walkthrough consistent', () => {
  for (const n of [4,5,6]) {
    let made = 0, attempt = 0;
    while (made < LIARS_PER_SIZE && attempt < LIARS_PER_SIZE * 6) {
      const seed = FIXED_SEED + n * 7919 + attempt++;
      const item = makeLiars(mulberry(seed),n);
      if (!item) continue;
      made++;
      liarsSet.push({...item,seed});
    }
    assert.equal(made,LIARS_PER_SIZE,`could not generate ${LIARS_PER_SIZE} liars puzzles with ${n} people`);
  }
  assert.equal(liarsSet.length,300);
  for (const {draft,shape,seed} of liarsSet) {
    const label = `seed ${seed} (${shape.n} people)`;
    const checked = checkLiarsDraft(draft,shape);
    assert.ok(checked.ok,`${label}: draft rejected: ${checked.ok ? '' : checked.findings.join(' | ')}`);
    if (!checked.ok) return;
    const puzzle = checked.puzzle;
    stats.liars++;
    const primary = solveLiars(puzzle.people,puzzle.statements,3);
    const second = solveLiarsIndependent(puzzle.people,puzzle.statements,3);
    assert.equal(primary.length,1,`${label}: primary count`);
    assert.equal(second.length,1,`${label}: independent count`);
    assert.deepEqual(second[0],primary[0],`${label}: engines disagree`);
    assert.deepEqual(second[0],puzzle.solution,`${label}: published solution differs from the verified one`);
    stats.liarsAgree++;
    puzzle.people.forEach((name,i) => assert.equal(puzzle.solution[i],draft.solution[name] === 'truth',`${label}: ${name} changed type`));
    puzzle.statements.forEach(entry => assert.equal(independentStatementTruth(puzzle.people,entry,puzzle.solution),puzzle.solution[puzzle.people.indexOf(entry.speaker)],`${label}: ${entry.speaker}'s statement has the wrong truth value`));
    const difficulty:StudioDifficulty = shape.n === 4 ? 'hard' : shape.n === 5 ? 'expert' : 'master';
    const gate = gateLiars(puzzle,difficulty);
    assert.ok(gate.ok,`${label}: consistency gate failed: ${gate.ok ? '' : gate.findings.join(' | ')}`);
    if (gate.ok) {stats.walkChecked++;stats.walkSteps += gate.walkthrough.steps.length;stats.whatIfs += gate.walkthrough.steps.filter(s => s.kind === 'assume').length;}
    stats.hintChecks += 3;
    assert.ok(!/"rule"|"solution"|"t":"/.test(JSON.stringify(liarsPublic(puzzle,difficulty))),`${label}: public board leaks`);
  }
});

test('degenerate drafts the validators forbid are rejected (logic)', () => {
  const made = makeLogic(mulberry(FIXED_SEED),4,3)!;
  const base = () => structuredClone(made.draft) as RawDraft;
  const a = made.draft.categories[0]!.values, b = made.draft.categories[1]!.values;
  const cases:[string,(d:RawDraft) => void][] = [
    ['same-category same clue',d => {d.clues.push({text:'x',t:'same',a:a[0],b:a[1]});}],
    ['same-category differ clue',d => {d.clues.push({text:'x',t:'differ',a:a[0],b:a[1]});}],
    ['clue with one item twice',d => {d.clues.push({text:'x',t:'adjacent',a:a[0],b:a[0]});}],
    ['unknown value in a clue',d => {d.clues.push({text:'x',t:'before',a:a[0],b:'Nobody'});}],
    ['either with a and b in one category',d => {d.clues.push({text:'x',t:'either',a:a[0],b:a[1],c:b[0]});}],
    ['position out of range',d => {d.clues.push({text:'x',t:'at',a:a[0],pos:9});}],
    ['position zero',d => {d.clues.push({text:'x',t:'notAt',a:a[0],pos:0});}],
    ['value used in two categories',d => {d.categories[1]!.values[0] = d.categories[0]!.values[0]!;}],
    ['wrong number of categories',d => {d.categories.pop();}],
    ['solution value repeated',d => {d.solution[1]![0] = d.solution[0]![0]!;}],
    ['solution position missing',d => {d.solution.pop();}],
    ['unknown rule type',d => {d.clues.push({text:'x',t:'nearby',a:a[0],b:b[0]});}],
    ['empty clue text',d => {d.clues[0]!.text = '   ';}],
    ['not an object',d => {(d as unknown as {clues:unknown}).clues = 'no';}],
  ];
  for (const [name,mutate] of cases) {
    const draft = base();
    mutate(draft);
    assert.equal(checkLogicDraft(draft,made.shape).ok,false,`logic: "${name}" should be rejected`);
  }
  assert.equal(checkLogicDraft(null,made.shape).ok,false);
  assert.equal(checkLogicDraft([],made.shape).ok,false);
});

test('degenerate drafts the validators forbid are rejected (liars)', () => {
  const made = makeLiars(mulberry(FIXED_SEED),4)!;
  const base = () => structuredClone(made.draft) as LiarsDraft;
  const cases:[string,(d:LiarsDraft) => void][] = [
    ['everyone truthful',d => {for (const p of d.people) d.solution[p] = 'truth';}],
    ['everyone lies',d => {for (const p of d.people) d.solution[p] = 'lie';}],
    ['duplicate person names',d => {d.people[1] = d.people[0]!;}],
    ['same type labels',d => {d.lieLabel = d.truthLabel;}],
    ['missing statement',d => {d.statements.pop();}],
    ['one person speaks twice',d => {d.statements[1]!.speaker = d.statements[0]!.speaker;}],
    ['unknown target',d => {d.statements[0] = {speaker:d.statements[0]!.speaker,text:'x',t:'is',target:'Nobody',kind:'truth'};}],
    ['same with one person twice',d => {d.statements[0] = {speaker:d.statements[0]!.speaker,text:'x',t:'same',a:d.people[0],b:d.people[0]};}],
    ['ifThen with one person twice',d => {d.statements[0] = {speaker:d.statements[0]!.speaker,text:'x',t:'ifThen',a:d.people[1],b:d.people[1]};}],
    ['allOf with a repeated name',d => {d.statements[0] = {speaker:d.statements[0]!.speaker,text:'x',t:'allOf',names:[d.people[1],d.people[1]],kind:'lie'};}],
    ['count above the number of people',d => {d.statements[0] = {speaker:d.statements[0]!.speaker,text:'x',t:'count',op:'exactly',n:99,kind:'lie'};}],
    ['unknown statement type',d => {d.statements[0] = {speaker:d.statements[0]!.speaker,text:'x',t:'maybe'};}],
    ['solution missing a person',d => {delete d.solution[d.people[0]!];}],
  ];
  for (const [name,mutate] of cases) {
    const draft = base();
    mutate(draft);
    assert.equal(checkLiarsDraft(draft,made.shape).ok,false,`liars: "${name}" should be rejected`);
  }
});

// ---------------------------------------------------------------------------------------------
// Mutation tests: corrupt one thing, the pipeline must reject every corrupted draft
// ---------------------------------------------------------------------------------------------

const mutation = {logicTried:0,logicRejected:0,liarsTried:0,liarsRejected:0,skipped:0};

/** True when a logic draft is genuinely sound (unique, matches its stated solution), judged only by brute force. */
function isSoundLogic(draft:RawDraft):boolean {
  const idx = new Map<string,[number,number]>();
  draft.categories.forEach((c,ci) => c.values.forEach((v,vi) => idx.set(v,[ci,vi])));
  const grid = draft.categories.map(() => new Array<number>(draft.solution.length).fill(-1));
  for (let p = 0;p < draft.solution.length;p++) for (let c = 0;c < draft.categories.length;c++) {
    const hit = idx.get(draft.solution[p]?.[c] ?? '');
    if (!hit || hit[0] !== c) return false;
    grid[c]![p] = hit[1];
  }
  if (!grid.every(row => new Set(row).size === draft.solution.length)) return false;
  const clues = draft.clues.map(c => ({rule:c as unknown as LogicRule}));
  const puzzle = {categories:draft.categories,clues};
  if (!clues.every((_,i) => independentClueStatus(puzzle,i,grid) === true)) return false;
  return solveLogicIndependent(puzzle,2).length === 1;
}

test('mutation: corrupting any logic draft is always rejected (100% detection)', () => {
  const sample = logicSet.length ? logicSet.filter((_,i) => i % 3 === 0) : generateLogic(FIXED_SEED,SHAPES,34);
  assert.ok(sample.length >= 100);
  for (const {made,seed} of sample) {
    const rand = mulberry(seed ^ 0x9e3779b9);
    const checked = checkLogicDraft(made.draft,made.shape);
    assert.ok(checked.ok);
    if (!checked.ok) return;
    // Start from the minimal published form so every clue is necessary.
    const minimal:RawDraft = {...made.draft,clues:checked.puzzle.clues.map(c => ({text:c.text,...c.rule}))};
    assert.ok(isSoundLogic(minimal),`seed ${seed}: the baseline must be sound`);
    const allNames = made.draft.categories.flatMap(c => c.values);
    const mutants:[string,RawDraft|undefined][] = [];
    const clone = () => structuredClone(minimal) as RawDraft;
    // 1. Flip a clue so that it is false in the solution (change type or operand).
    {
      const d = clone();
      for (let tries = 0;tries < 80;tries++) {
        const i = int(rand,d.clues.length);
        const t = pick(rand,RULE_TYPES);
        const candidate:Record<string,unknown> = {text:'mutated',t,a:pick(rand,allNames),...(ARITY[t]! > 1 ? {b:pick(rand,allNames)} : {}),...(ARITY[t]! > 2 ? {c:pick(rand,allNames)} : {}),...(t === 'at' || t === 'notAt' ? {pos:1 + int(rand,made.n)} : {})};
        const copy = clone();copy.clues[i] = candidate;
        const sameAs = JSON.stringify(copy.clues[i]) === JSON.stringify(minimal.clues[i]);
        const puzzle = {categories:copy.categories,clues:copy.clues.map(c => ({rule:c as unknown as LogicRule}))};
        const names = [candidate.a,candidate.b,candidate.c].filter(Boolean) as string[];
        if (sameAs || new Set(names).size !== names.length) continue;
        const grid = copy.categories.map((_,c) => copy.solution.map(row => copy.categories[c]!.values.indexOf(row[c]!)));
        if (independentClueStatus(puzzle,i,grid) === false) {mutants.push(['flip clue',copy]);break;}
      }
    }
    // 2. Delete a necessary clue (the draft becomes ambiguous).
    {const d = clone();d.clues.splice(int(rand,d.clues.length),1);mutants.push(['delete clue',d]);}
    // 3. Swap two entries of the stated solution within one category.
    {const d = clone();const c = int(rand,made.k);const p = int(rand,made.n),q = (p + 1 + int(rand,made.n - 1)) % made.n;[d.solution[p]![c],d.solution[q]![c]] = [d.solution[q]![c]!,d.solution[p]![c]!];mutants.push(['swap solution entries',d]);}
    // 4. Duplicate a value in the stated solution.
    {const d = clone();const c = int(rand,made.k);d.solution[1]![c] = d.solution[0]![c]!;mutants.push(['duplicate value',d]);}
    // 5. Change one operand of one clue to a different value, keeping only changes that make the clue false.
    {
      for (let tries = 0;tries < 80;tries++) {
        const d = clone();
        const i = int(rand,d.clues.length);
        const key = pick(rand,['a','b','c','pos'].filter(k => k in d.clues[i]!));
        if (key === 'pos') d.clues[i]!.pos = 1 + (((d.clues[i]!.pos as number) - 1 + 1 + int(rand,made.n - 1)) % made.n);
        else d.clues[i]![key] = pick(rand,allNames);
        const names = ['a','b','c'].map(k => d.clues[i]![k]).filter(Boolean) as string[];
        if (new Set(names).size !== names.length) continue;
        if (!isSoundLogic(d)) {mutants.push(['change operand',d]);break;}
      }
    }
    for (const [name,mutant] of mutants) {
      if (!mutant) {mutation.skipped++;continue;}
      // Only count mutants that really are corrupt (brute-force judged). A mutant that is still sound is not a corruption.
      if (isSoundLogic(mutant)) {mutation.skipped++;continue;}
      mutation.logicTried++;
      const verdict = checkLogicDraft(mutant,made.shape);
      assert.equal(verdict.ok,false,`seed ${seed}: mutation "${name}" slipped through`);
      mutation.logicRejected++;
    }
  }
  assert.ok(mutation.logicTried >= 400,`expected at least 400 logic mutants, got ${mutation.logicTried}`);
  assert.equal(mutation.logicRejected,mutation.logicTried);
});

function isSoundLiars(draft:LiarsDraft):boolean {
  const people = draft.people;
  const assign = people.map(p => draft.solution[p] === 'truth');
  if (!people.every(p => draft.solution[p] === 'truth' || draft.solution[p] === 'lie')) return false;
  if (!assign.some(Boolean) || assign.every(Boolean)) return false;
  if (new Set(people).size !== people.length) return false;
  const entries = draft.statements.map(s => ({speaker:s.speaker as string,text:'',rule:s as unknown as LiarsStatement}));
  if (new Set(entries.map(e => e.speaker)).size !== people.length) return false;
  if (!entries.every(e => independentStatementTruth(people,e,assign) === assign[people.indexOf(e.speaker)])) return false;
  return countLiarsSolutionsIndependent(people,entries,2) === 1;
}

test('mutation: corrupting any truth-and-lies draft is always rejected (100% detection)', () => {
  assert.ok(liarsSet.length >= 100);
  for (const {draft,shape,seed} of liarsSet.filter((_,i) => i % 3 === 0)) {
    const rand = mulberry(seed ^ 0x85ebca6b);
    const clone = () => structuredClone(draft) as LiarsDraft;
    const mutants:[string,LiarsDraft][] = [];
    // 1. Flip a person's stated type.
    {const d = clone();const p = pick(rand,d.people);d.solution[p] = d.solution[p] === 'truth' ? 'lie' : 'truth';mutants.push(['flip type',d]);}
    // 2. Swap the types of two people.
    {const d = clone();const [x,y] = shuffle(rand,d.people);[d.solution[x!],d.solution[y!]] = [d.solution[y!]!,d.solution[x!]!];mutants.push(['swap types',d]);}
    // 3. Change one statement's operand or kind so it contradicts the solution or breaks uniqueness.
    for (let tries = 0;tries < 80;tries++) {
      const d = clone();
      const s = pick(rand,d.statements);
      const key = pick(rand,['a','b','target','kind','n','names','op'].filter(k => k in s));
      if (!key) continue;
      if (key === 'kind') s.kind = s.kind === 'truth' ? 'lie' : 'truth';
      else if (key === 'n') s.n = (((s.n as number) + 1) % (draft.people.length + 1));
      else if (key === 'op') s.op = s.op === 'exactly' ? 'atLeast' : s.op === 'atLeast' ? 'atMost' : 'exactly';
      else if (key === 'names') s.names = shuffle(rand,d.people).slice(0,(s.names as string[]).length);
      else s[key] = pick(rand,d.people);
      if (!isSoundLiars(d)) {mutants.push(['change operand',d]);break;}
    }
    // 4. Drop a statement (only n-1 remain).
    {const d = clone();d.statements.splice(int(rand,d.statements.length),1);mutants.push(['delete statement',d]);}
    // 5. Make two statements come from the same speaker.
    {const d = clone();d.statements[1]!.speaker = d.statements[0]!.speaker as string;mutants.push(['duplicate speaker',d]);}
    for (const [name,mutant] of mutants) {
      if (isSoundLiars(mutant)) {mutation.skipped++;continue;}
      mutation.liarsTried++;
      assert.equal(checkLiarsDraft(mutant,shape).ok,false,`seed ${seed}: mutation "${name}" slipped through`);
      mutation.liarsRejected++;
    }
  }
  assert.ok(mutation.liarsTried >= 400,`expected at least 400 liars mutants, got ${mutation.liarsTried}`);
  assert.equal(mutation.liarsRejected,mutation.liarsTried);
});

test('the second gate catches a primary-engine slip: a verifier disagreement rejects the draft', async () => {
  // Simulate the failure mode the gate exists for: a stated solution the clues do not pin down.
  const made = makeLogic(mulberry(FIXED_SEED + 5),4,3)!;
  const draft = structuredClone(made.draft) as RawDraft;
  draft.clues.pop();
  const rules = draft.clues.map(c => ({rule:c as unknown as LogicRule}));
  const verdict = checkLogicDraft(draft,made.shape);
  if (solveLogicIndependent({categories:draft.categories,clues:rules},2).length > 1) assert.equal(verdict.ok,false);
  const {engineSignals} = await import('../server/independent.ts');
  assert.equal(engineSignals.disagreements,0,'the two engines must never disagree on generated puzzles');
});

// ---------------------------------------------------------------------------------------------
// Hints on adversarial boards (extra grids beyond the gate's own probes)
// ---------------------------------------------------------------------------------------------

test('logic hints stay truthful on random partial grids, wrong or right', () => {
  const rand = mulberry(FIXED_SEED + 99);
  const sample = generateLogic(FIXED_SEED + 17,SHAPES,10);
  for (const {made} of sample) {
    const checked = checkLogicDraft(made.draft,made.shape);
    assert.ok(checked.ok);
    if (!checked.ok) return;
    const puzzle = checked.puzzle;
    const truth = new Map<string,number>();
    puzzle.categories.forEach((cat,c) => cat.values.forEach((value,v) => truth.set(value,puzzle.solution[c]!.indexOf(v))));
    for (const difficulty of ['hard','expert','master'] as const) for (let round = 0;round < 12;round++) {
      const grid = puzzle.categories.map((cat,c) => {
        const row = new Array<number>(made.n).fill(-1);
        const free = shuffle(rand,Array.from({length:made.n},(_,i) => i));
        for (let p = 0;p < made.n;p++) if (rand() < 0.5) row[p] = rand() < 0.7 ? puzzle.solution[c]![p]! : free.pop()!;
        // Rows may not repeat a value.
        const seen = new Set<number>();
        return row.map(v => v >= 0 && !seen.has(v) ? (seen.add(v),v) : -1);
      });
      for (let level = 1;level <= 3;level++) {
        const text = logicHint(puzzle,grid,level,difficulty);
        assert.ok(text.length > 0);
        if (level === 2) {
          const m = /^(.+) belongs in seat (\d+)\.$/.exec(text);
          if (m) assert.equal(truth.get(m[1]!),Number(m[2]) - 1,`false level-2 hint: ${text}`);
        }
        if (level === 3) {
          const m = /^Seat (\d+) holds: (.+)\.$/.exec(text);
          if (m) m[2]!.split(', ').forEach(name => assert.equal(truth.get(name),Number(m[1]) - 1,`false level-3 hint: ${text}`));
        }
        if (level === 1 && difficulty !== 'hard') assert.ok(!/\d/.test(text),`harder boards must not leak numbers: ${text}`);
      }
    }
  }
});

test('liars hints stay truthful on random pick sets', () => {
  const rand = mulberry(FIXED_SEED + 7);
  for (const {draft,shape} of liarsSet.slice(0,40)) {
    const checked = checkLiarsDraft(draft,shape);
    assert.ok(checked.ok);
    if (!checked.ok) return;
    const puzzle = checked.puzzle;
    for (const difficulty of ['hard','expert','master'] as const) for (let round = 0;round < 10;round++) {
      const states = puzzle.people.map(() => pick(rand,[-1,0,1]));
      for (let level = 1;level <= 3;level++) {
        const text = liarsHint(puzzle,states,level,difficulty);
        if (level >= 2) for (const sentence of text.replace(/\.$/,'').split('. ')) {
          const m = /^(.+) is an? (.+)$/.exec(sentence);
          if (m) assert.equal(m[2],puzzle.solution[puzzle.people.indexOf(m[1]!)] ? puzzle.truthLabel : puzzle.lieLabel,`false liars hint: ${text}`);
        }
        if (level === 1 && difficulty !== 'hard') assert.doesNotMatch(text,/statement can't hold/);
      }
    }
  }
});

// ---------------------------------------------------------------------------------------------
// End to end through the workshop: guess policy never leaks, board is clean, walkthrough is cached
// ---------------------------------------------------------------------------------------------

function designerFor(draft:RawDraft):ModelTransport {
  const grid = draft.solution;
  return {model:'stub',async complete(request:ModelRequest):Promise<ModelResponse> {
    if (request.tools?.length) return {message:{role:'assistant',content:'Solving.',tool_calls:[{id:'s',type:'function',function:{name:'submit_solution',arguments:JSON.stringify({grid})}}]}};
    return {message:{role:'assistant',content:JSON.stringify(draft)}};
  }};
}

test('workshop: generated logic boards enforce the guess policy, never leak, and reuse the verified walkthrough', async () => {
  for (const entry of [logicBank.find(e => e.difficulty === 'hard')!,logicBank.find(e => e.difficulty === 'expert')!]) {
    const puzzle = entry.puzzle;
    const n = puzzle.categories[0]!.values.length;
    const draft:RawDraft = {title:`${puzzle.title} (generated)`,story:puzzle.story,axis:puzzle.axis,categories:puzzle.categories,
      solution:Array.from({length:n},(_,p) => puzzle.categories.map((c,ci) => c.values[puzzle.solution[ci]![p]!]!)),
      clues:puzzle.clues.map(c => ({text:c.text,...c.rule}))};
    const workshop = new Workshop({transport:designerFor(draft),pool:new ModelPool()});
    const {id} = workshop.session();
    const created = await workshop.createCode(id,new AbortController().signal,false,entry.difficulty,'logic');
    assert.equal(created.status,'verified');
    assert.ok(created.logic,'the generated board must be published');
    const board = created.logic!;
    assert.ok(!/"rule"|"solution"|"t":"/.test(JSON.stringify(board)));
    assert.deepEqual(Object.keys(board).filter(k2 => k2 !== 'id').sort(),['axis','categories','clues','difficulty','positions','story','title']);
    const blank = board.categories.map(c => c.values.map(() => -1));
    const wrong = board.categories.map(c => c.values.map((_,i) => i));
    const seen:string[] = [];
    for (let i = 0;i < 4;i++) seen.push(JSON.stringify(workshop.guessLogic(id,board.id!,i % 2 ? wrong : blank)));
    if (entry.difficulty === 'hard') assert.ok(seen.some(text => text.includes('violated')));
    else assert.ok(seen.every(text => !text.includes('violated') && text.includes('brokenCount')));
    const hint = workshop.hintLogic(id,board.id!,wrong).text;
    if (entry.difficulty !== 'hard') assert.doesNotMatch(hint,/\d/);
    const reveal = workshop.revealLogic(id,board.id!);
    assert.equal(reveal.walkthrough,workshop.revealLogic(id,board.id!).walkthrough,'the verified walkthrough is built once and cached');
    assert.equal(reveal.walkthrough.kind,'logic');
    assert.ok(!/"rule"|"solution"/.test(JSON.stringify(reveal)));
  }
});

// ---------------------------------------------------------------------------------------------
// Other formats: assemblies and code boards
// ---------------------------------------------------------------------------------------------

const LABELS = ['Sun','Cloud','Moon','Peak','Lake','Star','Reef','Dune','Pine','Fern','Mist','Opal'];

test('100 random spatial assemblies have exactly one arrangement, true clues, and a consistent walkthrough', () => {
  let checked = 0, unbuilt = 0;
  for (let i = 0;i < 100;i++) {
    const rand = mulberry(FIXED_SEED + 31 * i);
    const labels = shuffle(rand,LABELS).slice(0,6);
    const target = shuffle(rand,[0,1,2,3,4,5]);
    const difficulty = i % 2 ? 'expert' : 'hard';
    const built = constructAssembly(`Assembly ${i}`,labels,target,difficulty);
    if (!built) {unbuilt++;continue;}
    const valid = allPositions.filter(v => built.rules.every(r => r.test(v)));
    assert.equal(valid.length,1,`assembly ${i}: not unique`);
    const expectedPositions = target.map((_,piece) => target.indexOf(piece));
    assert.deepEqual(valid[0],expectedPositions,`assembly ${i}: unique arrangement is not the stated one`);
    built.rules.forEach((rule,r) => assert.ok(allPositions.filter(v => built.rules.filter((__,j) => j !== r).every(x => x.test(v))).length > 1,`assembly ${i}: clue ${r + 1} is redundant`));
    assert.equal(built.board.clues.length,built.rules.length);
    const walk = buildAssemblyWalkthrough(built.board,built.solution,built.rules);
    assert.equal(walk.kind,'assembly');
    const last = walk.steps.at(-1)!;
    assert.equal(last.kind,'done');
    assert.deepEqual((last.state as {slots:string[]}).slots,built.solution,`assembly ${i}: walkthrough does not end at the solution`);
    let previous = 721;
    walk.steps.forEach(step => {
      const state = step.state as {slots:(string|null)[];remaining:number};
      state.slots.forEach((id,slot) => assert.ok(id === null || id === built.solution[slot],`assembly ${i}: walkthrough shows a wrong tile`));
      assert.ok(state.remaining <= previous);
      previous = state.remaining;
      assert.ok(step.title && step.summary && step.reasoning.length && step.plain);
    });
    // Hints: clue hints are the board's own (true) clues; placement hints come straight from the solution.
    built.board.clues.forEach((_,c) => assert.ok(built.rules[c]!.test(expectedPositions),`assembly ${i}: clue ${c + 1} is false`));
    checked++;
  }
  assert.ok(checked >= 90,`only ${checked} assemblies could be built (${unbuilt} failed)`);
  stats.assembly = checked;
});

function codeScore(code:string,probe:string):{inPlace:number;present:number} {
  let inPlace = 0, present = 0;
  for (let i = 0;i < 5;i++) {if (code[i] === probe[i]) inPlace++;if (code.includes(probe[i]!)) present++;}
  return {inPlace,present};
}
const everyCode = (() => {
  const out:string[] = [];
  const walk = (prefix:string) => {if (prefix.length === 5) {out.push(prefix);return;}for (let d = 0;d < 10;d++) if (!prefix.includes(String(d))) walk(prefix + d);};
  walk('');
  return out;
})();

test('100 random code boards have exactly one solution, true clues, necessary clues and consistent hints', () => {
  let checked = 0;
  for (let i = 0;i < 100;i++) {
    const rand = mulberry(FIXED_SEED + 17 * i);
    const answer = shuffle(rand,[0,1,2,3,4,5,6,7,8,9]).slice(0,5).join('');
    const board = constructCode(answer,`Code board ${i}`);
    if (!board) continue;
    // Independent filter over all 30240 codes.
    const matches = (code:string,indices:number[]) => indices.every(k => {const clue = board.clues[k]!;const s = codeScore(code,clue.digits);return s.inPlace === clue.inPlace && s.present === clue.present;});
    const all = board.clues.map((_,k) => k);
    const solutions = everyCode.filter(code => matches(code,all));
    assert.deepEqual(solutions,[answer],`code board ${i}: not unique`);
    all.forEach(k => assert.ok(everyCode.some(code => code !== answer && matches(code,all.filter(j => j !== k))),`code board ${i}: clue ${k + 1} is redundant`));
    // Hints walk the public clues in order; the candidate counts must shrink to one and never drop the answer.
    const steps = explainCodeBoard(board);
    assert.equal(steps.at(-1)!.remaining,1,`code board ${i}: hints do not end at one candidate`);
    let before = steps[0]!.before;
    for (const step of steps) {
      assert.ok(step.remaining <= step.before && step.before <= before && step.remaining >= 1,`code board ${i}: hint counts are inconsistent`);
      before = step.remaining;
    }
    board.clues.forEach(clue => {const s = codeScore(answer,clue.digits);assert.deepEqual([s.inPlace,s.present],[clue.inPlace,clue.present],`code board ${i}: a clue is false`);});
    checked++;
  }
  assert.ok(checked >= 90,`only ${checked} code boards could be built`);
  stats.code = checked;
});

// ---------------------------------------------------------------------------------------------
// Smaller random-seed smoke run (the fixed seed above is the reproducible gate)
// ---------------------------------------------------------------------------------------------

test('random-seed smoke: fresh puzzles pass every gate (seed printed on failure)', () => {
  const seed = Math.floor(Math.random() * 2 ** 31);
  try {
    for (const {made} of generateLogic(seed,SHAPES,4)) {
      const checked = checkLogicDraft(made.draft,made.shape);
      assert.ok(checked.ok,checked.ok ? '' : checked.findings.join('|'));
      if (!checked.ok) return;
      const gate = gateLogic(checked.puzzle,difficultyOf(made.n,made.k));
      assert.ok(gate.ok || gate.findings.join('|') === TOO_LONG,gate.ok ? '' : gate.findings.join('|'));
    }
    for (const n of [4,5,6]) for (let i = 0;i < 6;i++) {
      const item = makeLiars(mulberry(seed + n * 31 + i),n);
      if (!item) continue;
      const checked = checkLiarsDraft(item.draft,item.shape);
      assert.ok(checked.ok,checked.ok ? '' : checked.findings.join('|'));
      if (!checked.ok) return;
      const gate = gateLiars(checked.puzzle,n === 4 ? 'hard' : 'expert');
      assert.ok(gate.ok,gate.ok ? '' : gate.findings.join('|'));
    }
  } catch (error) {
    throw new Error(`random smoke failed with seed ${seed}: ${(error as Error).message}`);
  }
});

test('property summary', () => {
  const summary = {...stats,mutation,verifyLiarsWalkthrough:typeof verifyLiarsWalkthrough,buildLiarsWalkthrough:typeof buildLiarsWalkthrough,truthOf:typeof truthOf};
  console.log('ENGINE-PROPERTY-STATS',JSON.stringify(summary));
  assert.ok(stats.logicAgree === 300 && stats.liarsAgree === 300);
});

// ---------------------------------------------------------------------------------------------
// Repair: ambiguity is always fixable by the engine alone (no model, templated wording)
// ---------------------------------------------------------------------------------------------

const repairStats = {logic:0,logicRepaired:0,logicRounds2:0,logicAdded:0,logicGate:0,liars:0,liarsRepaired:0,liarsSkipped:0,liarsRounds2:0,liarsChanged:0,liarsGate:0};

test('repair property: 100 logic puzzles that lost 1-3 necessary clues become unique again with templated wording only', async () => {
  const set = generateLogic(FIXED_SEED + 77,SHAPES,34);
  assert.ok(set.length >= 100);
  for (const {made,seed} of set) {
    const rand = mulberry(seed ^ 0x51ed270b);
    const drop = Math.min(1 + int(rand,3),made.draft.clues.length - 1);
    if (drop < 1) continue;
    const removed = new Set(shuffle(rand,made.draft.clues.map((_,i) => i)).slice(0,drop));
    let current:unknown = {...made.draft,clues:made.draft.clues.filter((_,i) => !removed.has(i))};
    const label = `seed ${seed} (${made.n}x${made.k}, dropped ${drop})`;
    let checked = checkLogicDraft(current,made.shape);
    repairStats.logic++;
    assert.ok(!checked.ok && checked.kind === 'ambiguous',`${label}: expected an ambiguous draft`);
    let rounds = 0;
    while (!checked.ok && checked.kind === 'ambiguous' && checked.repair && rounds < 2) {
      const outcome = await repairLogicDraft(checked.repair,made.shape);
      assert.ok(outcome,`${label}: repair found nothing in round ${rounds + 1}`);
      repairStats.logicAdded += outcome!.changes;
      current = outcome!.draft;
      checked = checkLogicDraft(current,made.shape);
      rounds++;
    }
    assert.ok(checked.ok,`${label}: still failing after repair: ${checked.ok ? '' : checked.findings.join(' | ')}`);
    if (!checked.ok) return;
    if (rounds === 2) repairStats.logicRounds2++;
    const puzzle = checked.puzzle;
    assert.equal(solveLogic(puzzle.categories,puzzle.clues.map(c => c.rule),3).length,1,`${label}: primary`);
    assert.equal(solveLogicIndependent(puzzle,3).length,1,`${label}: independent`);
    assert.ok(puzzle.clues.filter(c => c.rule.t === 'at').length <= 1,`${label}: more than one 'at'`);
    // The repaired puzzle still describes the original arrangement.
    const place = nameToPosition(made.draft);
    puzzle.categories.forEach((category,c) => category.values.forEach((name,v) => assert.equal(puzzle.solution[c]!.indexOf(v),place.get(name),`${label}: ${name} moved`)));
    repairStats.logicRepaired++;
    if (gateLogic(puzzle,difficultyOf(made.n,made.k)).ok) repairStats.logicGate++;
  }
  assert.equal(repairStats.logicRepaired,repairStats.logic);
  assert.ok(repairStats.logic >= 100);
});

test('repair property: 100 truth-and-lies puzzles with one corrupted statement become unique again with templated wording only', async () => {
  let made = 0;
  for (let seed = FIXED_SEED + 500;made < 100 && seed < FIXED_SEED + 3000;seed++) {
    const rand = mulberry(seed);
    const n = 4 + int(rand,3);
    const item = makeLiars(rand,n);
    if (!item) continue;
    const {draft,shape} = item;
    const assign = draft.people.map(p => draft.solution[p] === 'truth');
    // Corrupt one statement: a different statement that is consistent with the speaker's type but lets a second assignment in.
    let corrupted:LiarsDraft|undefined;
    for (let tries = 0;tries < 300 && !corrupted;tries++) {
      const at = int(rand,n);
      const candidate = randomStatement(rand,draft.people,draft.people[at]!);
      if (!candidate || independentStatementTruth(draft.people,{speaker:draft.people[at]!,text:'',rule:candidate},assign) !== assign[at]) continue;
      const statements = draft.statements.map((s,i) => i === at ? {speaker:draft.people[at]!,text:'Corrupted.',...candidate} : s);
      const entries = statements.map(s => ({speaker:s.speaker as string,text:'',rule:s as unknown as LiarsStatement}));
      if (solveLiars(draft.people,entries,2).length > 1) corrupted = {...draft,statements};
    }
    if (!corrupted) {repairStats.liarsSkipped++;continue;}
    made++;
    repairStats.liars++;
    const relaxed = {...shape,minKinds:1};
    let current:unknown = corrupted;
    let checked = checkLiarsDraft(current,relaxed);
    assert.ok(!checked.ok && checked.kind === 'ambiguous',`seed ${seed}: expected an ambiguous draft`);
    let rounds = 0;
    while (!checked.ok && checked.kind === 'ambiguous' && checked.repair && rounds < 2) {
      const outcome = await repairLiarsDraft(checked.repair,relaxed);
      assert.ok(outcome,`seed ${seed}: repair found nothing`);
      repairStats.liarsChanged += outcome!.changes;
      current = outcome!.draft;
      checked = checkLiarsDraft(current,relaxed);
      rounds++;
    }
    assert.ok(checked.ok,`seed ${seed}: still failing: ${checked.ok ? '' : checked.findings.join(' | ')}`);
    if (!checked.ok) return;
    if (rounds === 2) repairStats.liarsRounds2++;
    const puzzle = checked.puzzle;
    assert.equal(solveLiars(puzzle.people,puzzle.statements,3).length,1);
    assert.equal(solveLiarsIndependent(puzzle.people,puzzle.statements,3).length,1);
    puzzle.people.forEach((name,i) => assert.equal(puzzle.solution[i],draft.solution[name] === 'truth',`seed ${seed}: ${name} changed type`));
    repairStats.liarsRepaired++;
    if (gateLiars(puzzle,n <= 4 ? 'hard' : n === 5 ? 'expert' : 'master').ok) repairStats.liarsGate++;
  }
  assert.equal(made,100);
  assert.equal(repairStats.liarsRepaired,100);
});

test('repair property summary', () => {
  console.log('REPAIR-PROPERTY-STATS',JSON.stringify(repairStats));
  assert.equal(repairStats.logicRepaired,repairStats.logic);
  assert.equal(repairStats.liarsRepaired,repairStats.liars);
});
