import assert from 'node:assert/strict';
import {beforeEach,test} from 'node:test';
import {Workshop} from '../server/workshop.ts';
import {AXIS_NOUNS,NAME_POOLS,NOUNS,ROLES,SETTINGS,TWISTS,RecentMemory,ShuffleBag,avoidFrom,drawIngredients,ingredientBlock,processRecent,recentFindings} from '../server/variety.ts';
import {checkLogicDraft,createLogic,shapeFor} from '../server/logic.ts';
import {checkLiarsDraft,createLiars,liarsShape} from '../server/liars.ts';
import {logicBank} from '../server/logic-bank.ts';
import {liarsBank} from '../server/liars-bank.ts';
import {gateLiars,gateLogic} from '../server/consistency.ts';
import {solveLiars} from '../server/liars.ts';
import {solveLiarsIndependent,solveLogicIndependent} from '../server/independent.ts';
import {solveLogic} from '../server/logic.ts';
import {ModelBudget,ModelPool} from '../server/model.ts';
import type {ModelRequest,ModelResponse,ModelTransport} from '../server/model.ts';

beforeEach(() => processRecent.clear());

test('ingredient pools are large and free of duplicates', () => {
  for (const [name,pool,min] of [['settings',SETTINGS,40],['roles',ROLES,40],['twists',TWISTS,30],['axis nouns',AXIS_NOUNS,40],['nouns',NOUNS,300]] as const) {
    assert.ok(pool.length >= min,`${name}: ${pool.length} < ${min}`);
    assert.equal(new Set(pool.map(x => x.toLowerCase())).size,pool.length,`${name} has duplicates`);
  }
  assert.ok(Object.keys(NAME_POOLS).length >= 12);
  for (const [pool,names] of Object.entries(NAME_POOLS)) assert.ok(names.length >= 8 && new Set(names).size === names.length,`${pool} name pool`);
  const space = SETTINGS.length * ROLES.length * TWISTS.length * AXIS_NOUNS.length;
  console.log('VARIETY-COMBINATIONS',space,'settings x roles x twists x axis nouns, times C(nouns,6) and the name pools');
  assert.ok(space > 2_000_000);
});

function recorder(replies:(request:ModelRequest) => string):ModelTransport & {requests:ModelRequest[]} {
  const requests:ModelRequest[] = [];
  return {model:'stub',requests,async complete(request):Promise<ModelResponse> {
    requests.push(request);
    return {message:{role:'assistant',content:replies(request)}};
  }};
}

const requiredBlock = (request:ModelRequest) => {
  const text = request.messages[0]!.content ?? '';
  return text.slice(text.indexOf('REQUIRED ingredients'),text.indexOf('Make the story your own'));
};

test('100 consecutive logic and liars designer prompts share no identical ingredient set, ask for temperature 1 and demand the ingredients', async () => {
  const transport = recorder(() => 'not json');
  const blocks = new Set<string>();
  const pool = new ModelPool();
  for (let i = 0;i < 50;i++) {
    const budget = new ModelBudget({maxCalls:10,timeoutMs:20_000});
    await createLogic({transport,pool,budget},'hard');await createLiars({transport,pool,budget},'hard');
    budget.dispose();
  }
  const firstAttempts = transport.requests.filter((_,i) => i % 2 === 0);
  assert.equal(firstAttempts.length,100);
  for (const request of firstAttempts) {
    const block = requiredBlock(request);
    assert.match(block,/Setting: .*Cast: .*Complication:/);
    assert.match(block,/names from this pool/);
    assert.match(block,/row noun \(axis\) must be one of/);
    assert.equal(request.temperature,1);
    blocks.add(block);
  }
  assert.equal(blocks.size,100,'every prompt must carry a different ingredient set');
  const settings = new Set(firstAttempts.map(r => /Setting: ([^.]*)\./.exec(requiredBlock(r))![1]));
  console.log('VARIETY-100-PROMPTS',JSON.stringify({distinctIngredientSets:blocks.size,distinctSettings:settings.size}));
});

test('recent titles and values are listed in the prompt and repeated drafts get rejected', () => {
  const memory = new RecentMemory(40);
  memory.remember('The Spice Bazaar',['Asha','Bilal','Chen','Dara','Cumin']);
  const avoid = avoidFrom(memory);
  assert.match(ingredientBlock(drawIngredients(),avoid),/spice bazaar/);
  assert.match(recentFindings('The Spice Bazaar!',[],avoid) ?? '',/used recently/);
  assert.equal(recentFindings('Fresh title',['Asha','Bilal'],avoid),undefined,'two repeated values are allowed');
  assert.match(recentFindings('Fresh title',['Asha','Bilal','Chen'],avoid) ?? '',/used in recent puzzles/);
  const bank = logicBank[0]!.puzzle;
  const draft = {title:bank.title,story:bank.story,axis:bank.axis,categories:bank.categories,
    solution:Array.from({length:4},(_,p) => bank.solution.map((row,c) => bank.categories[c]!.values[row[p]!])),clues:bank.clues.map(c => ({text:c.text,...c.rule}))};
  const shape = {...shapeFor('hard'),minClues:4,minKinds:3};
  assert.equal(checkLogicDraft(draft,shape).ok,true);
  const own = new RecentMemory();own.remember(bank.title,[]);
  const rejected = checkLogicDraft(draft,shape,undefined,avoidFrom(own));
  assert.ok(!rejected.ok && /used recently/.test(rejected.findings[0]!));
  const values = new RecentMemory();values.remember('Other',bank.categories.flatMap(c => c.values));
  const rejectedValues = checkLogicDraft({...draft,title:'Brand new'},shape,undefined,avoidFrom(values));
  assert.ok(!rejectedValues.ok && /recent puzzles/.test(rejectedValues.findings[0]!));
  const liars = liarsBank[0]!.puzzle;
  const liarsDraft = {...liars,solution:Object.fromEntries(liars.people.map((p,i) => [p,liars.solution[i] ? 'truth' : 'lie'])),statements:liars.statements.map(s => ({speaker:s.speaker,text:s.text,...s.rule}))};
  const lm = new RecentMemory();lm.remember(liars.title,[]);
  assert.equal(checkLiarsDraft(liarsDraft,{...liarsShape('hard'),minKinds:3}).ok,true);
  assert.equal(checkLiarsDraft(liarsDraft,{...liarsShape('hard'),minKinds:3},undefined,avoidFrom(lm)).ok,false);
});

test('process-wide recency is bounded to 40 puzzles', () => {
  const memory = new RecentMemory(40);
  for (let i = 0;i < 100;i++) memory.remember(`Title ${i}`,[`value${i}`]);
  assert.equal(memory.size,40);
  assert.ok(!memory.titles.includes('title 59') && memory.titles.includes('title 99'));
});

test('the shuffle bag covers everything before repeating and never repeats back to back', () => {
  for (const size of [2,3,6,9,12]) {
    const bag = new ShuffleBag(size);
    const draws = Array.from({length:size * 40},() => bag.next());
    for (let i = 1;i < draws.length;i++) assert.notEqual(draws[i],draws[i - 1],`size ${size}: repeated ${draws[i]} at ${i}`);
    for (let round = 0;round < 40;round++) assert.equal(new Set(draws.slice(round * size,(round + 1) * size)).size,size,`size ${size}: round ${round} is not a permutation`);
  }
});

test('offline practice riddles are served in random order without back-to-back repeats and cover the whole bank', () => {
  const workshop = new Workshop();
  const {id} = workshop.session();
  assert.ok(logicBank.length >= 9 && liarsBank.length >= 9,'banks hold at least 3 + 3 and 3 + 3 hand-built riddles');
  const orders = new Set<string>();
  for (const [name,size,draw] of [
    ['logic',logicBank.length,() => workshop.practiceLogic(id).logic!.title],
    ['liars',liarsBank.length,() => workshop.practiceLiars(id).liars!.title],
  ] as const) {
    const titles = Array.from({length:size * 6},draw);
    for (let i = 1;i < titles.length;i++) assert.notEqual(titles[i],titles[i - 1],`${name}: same puzzle twice in a row`);
    for (let round = 0;round < 6;round++) {
      const slice = titles.slice(round * size,(round + 1) * size);
      assert.equal(new Set(slice).size,size,`${name}: round ${round} must show every riddle once`);
      orders.add(`${name}:${slice.join('|')}`);
    }
  }
  assert.ok(orders.size >= 8,'orders should differ between rounds');
});

test('every hand-built bank riddle is unique, minimal, agreed by both engines, and passes the full consistency gate', () => {
  for (const {difficulty,puzzle} of logicBank) {
    const rules = puzzle.clues.map(c => c.rule);
    assert.equal(solveLogic(puzzle.categories,rules,3).length,1,puzzle.title);
    assert.equal(solveLogicIndependent(puzzle,3).length,1,puzzle.title);
    puzzle.clues.forEach((_,i) => assert.ok(solveLogicIndependent({categories:puzzle.categories,clues:puzzle.clues.filter((__,j) => j !== i)},2).length > 1,`${puzzle.title}: clue ${i + 1} redundant`));
    const gate = gateLogic(puzzle,difficulty);
    assert.ok(gate.ok,`${puzzle.title}: ${gate.ok ? '' : gate.findings.join(' | ')}`);
  }
  for (const {difficulty,puzzle} of liarsBank) {
    assert.equal(solveLiars(puzzle.people,puzzle.statements,3).length,1,puzzle.title);
    assert.deepEqual(solveLiarsIndependent(puzzle.people,puzzle.statements,3),[puzzle.solution],puzzle.title);
    const gate = gateLiars(puzzle,difficulty);
    assert.ok(gate.ok,`${puzzle.title}: ${gate.ok ? '' : gate.findings.join(' | ')}`);
  }
  assert.equal(new Set(logicBank.map(e => e.puzzle.title)).size,logicBank.length);
  assert.equal(new Set(liarsBank.map(e => e.puzzle.title)).size,liarsBank.length);
  assert.ok(logicBank.filter(e => e.difficulty === 'hard').length >= 4 && logicBank.filter(e => e.difficulty === 'expert').length >= 4);
  assert.ok(liarsBank.filter(e => e.difficulty === 'hard').length >= 4 && liarsBank.filter(e => e.difficulty === 'expert').length >= 4);
});

test('a generated riddle ships with its verified walkthrough so reveal does not recompute', async () => {
  const bank = liarsBank[0]!.puzzle;
  const draft = {...bank,solution:Object.fromEntries(bank.people.map((p,i) => [p,bank.solution[i] ? 'truth' : 'lie'])),statements:bank.statements.map(s => ({speaker:s.speaker,text:s.text,...s.rule}))};
  const transport:ModelTransport = {model:'stub',async complete(request) {
    if (request.tools?.length) return {message:{role:'assistant',content:'ok',tool_calls:[{id:'a',type:'function',function:{name:'submit_solution',arguments:JSON.stringify({assignment:draft.solution})}}]}};
    return {message:{role:'assistant',content:JSON.stringify(draft)}};
  }};
  const context = {transport,pool:new ModelPool(),budget:new ModelBudget({maxCalls:30,timeoutMs:10_000})};
  const result = await createLiars(context,'hard');
  context.budget.dispose();
  assert.ok(result.puzzle && result.walkthrough);
  assert.equal(result.walkthrough.kind,'liars');
  assert.equal(result.walkthrough.steps.at(-1)!.kind,'done');
});
