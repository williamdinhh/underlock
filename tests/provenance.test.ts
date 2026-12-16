import assert from 'node:assert/strict';
import {beforeEach,test} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {Workshop} from '../server/workshop.ts';
import {hybridFixture} from '../server/seeds.ts';
import {puzzleBank} from '../server/puzzle-bank.ts';
import {logicBank} from '../server/logic-bank.ts';
import {liarsBank} from '../server/liars-bank.ts';
import {escapeSeams} from '../server/escape.ts';
import {generatedOrigin,verifiedFrom} from '../server/provenance.ts';
import {processRecent} from '../server/variety.ts';
import type {ModelRequest,ModelResponse,ModelTransport} from '../server/model.ts';
import type {LogicPuzzle} from '../server/logic.ts';
import type {LiarsPuzzle} from '../server/liars.ts';
import type {Provenance,VerifiedCheck} from '../shared/public.ts';
import type {ChallengeResult,CodeCreation} from '../shared/challenge.ts';

beforeEach(() => {
  processRecent.clear();
  escapeSeams.pickPattern = () => 'alternate';
});

// ---------------------------------------------------------------------------------------------
// Counting stub. It answers every kind of request the generators make and records each one, so the
// tests can compare what the payload CLAIMS with the calls that REALLY happened.
// ---------------------------------------------------------------------------------------------
type Counting = ModelTransport & {requests:ModelRequest[];roles:()=>Record<string,number>;untagged:()=>number;mode:'logic'|'liars'|'none';designed:number;reviewer:'ok'|'down'};

const call = (name:string,args:object,id='c') => ({id,type:'function' as const,function:{name,arguments:JSON.stringify(args)}});
const say = (value:unknown):ModelResponse => ({message:{role:'assistant',content:JSON.stringify(value)}});
const useTools = (...calls:ReturnType<typeof call>[]):ModelResponse => ({message:{role:'assistant',content:null,tool_calls:calls}});
const LABELS = ['Sun','Cloud','Moon','Peak','Lake','Star','Reed','Fern','Cove','Dune','Mesa','Kelp','Iris','Opal','Lark','Wren'];

function logicDraft(puzzle:LogicPuzzle) {
  const n = puzzle.categories[0]!.values.length;
  return {
    title:puzzle.title,story:puzzle.story,axis:puzzle.axis,categories:puzzle.categories,
    solution:Array.from({length:n},(_,p) => puzzle.solution.map((row,c) => puzzle.categories[c]!.values[row[p]!])),
    clues:puzzle.clues.map(clue => ({text:clue.text,...clue.rule})),
  };
}
function liarsDraft(puzzle:LiarsPuzzle) {
  return {
    title:puzzle.title,story:puzzle.story,truthLabel:puzzle.truthLabel,lieLabel:puzzle.lieLabel,people:[...puzzle.people],
    solution:Object.fromEntries(puzzle.people.map((name,i) => [name,puzzle.solution[i] ? 'truth' : 'lie'])),
    statements:puzzle.statements.map(entry => ({speaker:entry.speaker,text:entry.text,...entry.rule})),
  };
}
const hardLogic = logicBank.filter(entry => entry.difficulty === 'hard').map(entry => entry.puzzle);
const hardLiars = liarsBank.filter(entry => entry.difficulty === 'hard').map(entry => entry.puzzle);

function counting():Counting {
  let titles = 0, logicTurn = 0, liarsTurn = 0;
  let lastLogic:LogicPuzzle|undefined, lastLiars:LiarsPuzzle|undefined;
  const requests:ModelRequest[] = [];
  const stub:Counting = {
    model:'counting-stub',requests,mode:'none',designed:0,reviewer:'ok',
    roles:() => requests.reduce<Record<string,number>>((all,request) => {all[request.role ?? 'untagged'] = (all[request.role ?? 'untagged'] ?? 0) + 1;return all;},{}),
    untagged:() => requests.filter(request => !request.role).length,
    async complete(request):Promise<ModelResponse> {
      requests.push(request);
      const prompt = request.messages[0]?.content ?? '';
      const names = request.tools?.map(tool => tool.function.name) ?? [];
      const observed = request.messages.findLast(message => message.role === 'tool');
      if (names.includes('submit_order')) {
        if (observed) return useTools(call('submit_order',{order:JSON.parse(observed.content).arrangements[0]}));
        const view = JSON.parse(request.messages[1]!.content ?? '{}');
        return useTools(call('apply_clues',{clues:view.clues.map((_:unknown,index:number) => index + 1)}));
      }
      if (names.includes('plan_route')) {
        return observed ? useTools(call('move',{directions:JSON.parse(observed.content).directions})) : useTools(call('plan_route',{}));
      }
      if (names.includes('submit_solution')) {
        if (stub.mode === 'liars') {
          return useTools(call('submit_solution',{assignment:Object.fromEntries(lastLiars!.people.map((name,i) => [name,lastLiars!.solution[i] ? 'truth' : 'lie']))}));
        }
        return useTools(call('submit_solution',{grid:logicDraft(lastLogic!).solution}));
      }
      if (prompt.startsWith('You are a blind playtester')) {
        if (observed) return say({inference:'The route decides the exit.',evidence:[JSON.parse(observed.content).observation.message],ambiguities:[]});
        const view = JSON.parse(request.messages[1]!.content ?? '{}') as {scene:{actions:{id:string}[]}};
        const ids = view.scene.actions.map(action => action.id);
        const path = ids.includes('turn') ? ['turn','send','turn','send','turn','send'] : ['throw','feed','release'];
        return useTools(...path.map((actionId,index) => call('act',{actionId},String(index))));
      }
      if (names.includes('apply_clues') && names.includes('submit_guess')) {
        if (observed) return useTools(call('submit_guess',{answer:JSON.parse(observed.content).candidates[0]}));
        const view = JSON.parse(request.messages[1]!.content ?? '{}');
        return useTools(call('apply_clues',{indices:view.clues.map((_:unknown,index:number) => index)}));
      }
      if (names.includes('submit_guess')) return useTools(call('submit_guess',{answer:'the secret'}));
      if (request.role === 'reviewer') return stub.reviewer === 'down' ? {message:{role:'assistant',content:'not json'}} : say({verdict:'ok',issues:[]});
      if (prompt.startsWith('Invent a spatial')) return say({title:`Gallery ${++titles}`,labels:LABELS.slice(titles % 5,titles % 5 + 6).map(label => `${label} ${titles}`)});
      if (prompt.startsWith('Design a mechanical escape exit')) return say({title:`Exit ${++titles}`});
      if (prompt.startsWith('Invent an original title')) return say({title:`Vault ${++titles}`});
      if (prompt.startsWith('Invent a fresh movement puzzle seed')) return say({title:`Express ${++titles}`});
      if (prompt.startsWith('You design physical hidden-rule')) {
        stub.designed++;
        const {brief} = JSON.parse(request.messages[1]!.content ?? '{}') as {brief:{difficulty:'easy'|'medium'|'hard'|'expert'}};
        return say({...structuredClone(hybridFixture),title:`Machine ${++titles}`,difficulty:brief.difficulty});
      }
      if (stub.mode === 'logic') {
        lastLogic = hardLogic[logicTurn++ % hardLogic.length]!;
        return {message:{role:'assistant',content:JSON.stringify(logicDraft(lastLogic))}};
      }
      if (stub.mode === 'liars') {
        lastLiars = hardLiars[liarsTurn++ % hardLiars.length]!;
        return {message:{role:'assistant',content:JSON.stringify(liarsDraft(lastLiars))}};
      }
      return {message:{role:'assistant',content:'{}'}};
    },
  };
  return stub;
}

const signal = () => new AbortController().signal;
const checksOf = (payload:{verifiedBy?:VerifiedCheck[]}) => new Set(payload.verifiedBy);

/** The contract: what the payload claims must be backed by calls the stub actually saw. */
function assertHonest(label:string,payload:{provenance?:Provenance;verifiedBy?:VerifiedCheck[];modelCalls?:number},stub:Counting,expected:Provenance) {
  assert.equal(payload.provenance,expected,`${label}: provenance`);
  assert.ok(Array.isArray(payload.verifiedBy),`${label}: verifiedBy present`);
  const roles = stub.roles();
  const checks = checksOf(payload);
  if (payload.provenance === 'ai-designed') assert.ok((roles.designer ?? 0) > 0,`${label}: ai-designed needs a designer call`);
  if (checks.has('blind-solver')) assert.ok((roles.solver ?? 0) > 0,`${label}: blind-solver needs a solver call`);
  if (checks.has('tool-assisted-solver')) assert.ok((roles['tool-solver'] ?? 0) > 0,`${label}: tool-assisted-solver needs a tool-solver call`);
  if (checks.has('reviewer')) assert.ok((roles.reviewer ?? 0) > 0,`${label}: reviewer needs a reviewer call`);
  assert.equal(stub.untagged(),0,`${label}: every model call declares a role`);
  if (payload.modelCalls !== undefined) assert.ok(payload.modelCalls <= stub.requests.length,`${label}: modelCalls never exceeds the real requests`);
}

function freshWorkshop(options:{bank?:boolean} = {}) {
  const stub = counting();
  const workshop = new Workshop({transport:stub,...(options.bank ? {puzzleBank,automaticGeneration:false} : {})});
  return {stub,workshop,...workshop.session()};
}

// ---------------------------------------------------------------------------------------------
// Every creation path with the counting stub
// ---------------------------------------------------------------------------------------------
test('logic and liars riddles are ai-designed: a designer call, the engine, a second verifier and a blind solver', async () => {
  for (const mode of ['logic','liars'] as const) {
    const {stub,workshop,id} = freshWorkshop();
    stub.mode = mode;
    try {
      const made = await workshop.createCode(id,signal(),false,'hard',mode);
      assert.equal(made.status,'verified');
      assertHonest(mode,made,stub,'ai-designed');
      assert.deepEqual([...checksOf(made)].sort(),['blind-solver','engine','reviewer','second-verifier']);
      assert.equal(made.modelCalls,stub.requests.length);
      assert.ok(made.logic || made.liars);
    } finally {workshop.shutdown();}
  }
});

test('a reviewer call that returns no usable verdict is not listed as a review', async () => {
  const {stub,workshop,id} = freshWorkshop();
  stub.mode = 'logic';
  stub.reviewer = 'down';
  try {
    const made = await workshop.createCode(id,signal(),false,'hard','logic');
    assert.equal(made.status,'verified');
    assert.ok((stub.roles().reviewer ?? 0) > 0,'the reviewer was called');
    assert.ok(!checksOf(made).has('reviewer'),'but no review happened');
    assertHonest('logic without review',made,stub,'ai-designed');
  } finally {workshop.shutdown();}
});

test('code, linked and assembly boards are code-generated, themed by a model and checked by a tool-assisted solver', async () => {
  for (const [label,format,difficulty] of [['code','code','expert'],['linked','linked','expert'],['assembly','assembly','hard']] as const) {
    const {stub,workshop,id} = freshWorkshop();
    try {
      const made = await workshop.createCode(id,signal(),false,difficulty,format);
      assert.equal(made.status,'verified',label);
      assertHonest(label,made,stub,'code-generated');
      assert.equal((stub.roles().designer ?? 0),0,`${label}: no model designed the structure`);
      assert.ok((stub.roles().themer ?? 0) > 0,`${label}: a model supplied the title or tile names`);
      assert.ok(checksOf(made).has('tool-assisted-solver'),label);
      assert.ok(!checksOf(made).has('blind-solver'),`${label}: a tool-assisted solver is not a blind solver`);
    } finally {workshop.shutdown();}
  }
});

test('all three movement variants are code-generated and tool-assisted', async () => {
  for (const format of ['drift','switchback','echo'] as const) {
    const stub = counting();
    let now = 0;
    const workshop = new Workshop({transport:stub,now:() => now});
    const {id} = workshop.session();
    try {
      // The server picks switchback or echo itself after a movement puzzle, so ask for movement until the variant matches.
      let made:CodeCreation|undefined;
      for (let attempt = 0;attempt < 30 && made?.drift?.variant !== (format === 'drift' ? 'glide' : format);attempt++) {
        now += 6_000;
        made = await workshop.createCode(id,signal(),false,'hard','drift');
        if (made.status !== 'verified') continue;
        assertHonest(format,made,stub,'code-generated');
        assert.ok(checksOf(made).has('tool-assisted-solver'));
        assert.ok(!checksOf(made).has('blind-solver'));
      }
      assert.equal(made?.drift?.variant,format === 'drift' ? 'glide' : format);
    } finally {workshop.shutdown();}
  }
});

test('escape routes label the tile station and the exit machine separately; the exit is a code template played blind', async () => {
  const {stub,workshop,id,snapshot} = freshWorkshop();
  try {
    const made = await workshop.createCode(id,signal(),false,'master','escape');
    assert.equal(made.status,'verified');
    assert.ok(made.assembly);
    assertHonest('escape station 1',made,stub,'code-generated');
    assert.ok(checksOf(made).has('tool-assisted-solver'));
    assert.ok(!checksOf(made).has('blind-solver'),'the tile station was not solved blind');
    // The arrangement is private; read it through the walkthrough gate like a player who took a hint.
    workshop.hintAssembly(id,made.assembly.id!);
    const steps = workshop.revealAssembly(id,made.assembly.id!).steps.at(-1)?.placement;
    assert.ok(steps);
    const labels = made.assembly.pieces;
    const solved = steps.map(label => labels.find(piece => piece.label === label)!.id);
    const unlocked = workshop.guessAssembly(id,made.assembly.id!,solved);
    assert.ok(unlocked.readyToken);
    const opened = workshop.dispatch(id,snapshot.game.scene.id,{type:'open',readyToken:unlocked.readyToken});
    assert.equal(opened.game.provenance,'code-generated');
    assert.ok(opened.game.verifiedBy?.includes('blind-solver'));
    assert.ok(!opened.game.verifiedBy?.includes('tool-assisted-solver'));
    assert.equal(opened.game.source,'generated');
  } finally {workshop.shutdown();}
});

test('Impossible trials are made by code: every station says so and keeps its own checks', async () => {
  const {stub,workshop,id,snapshot} = freshWorkshop();
  try {
    const first = await workshop.createCode(id,signal(),true,'impossible');
    assert.equal(first.status,'verified');
    assertHonest('trial station 1',first,stub,'code-generated');
    assert.ok(checksOf(first).has('tool-assisted-solver'));
    assert.equal(stub.roles().designer ?? 0,0);
    assert.ok(first.board || first.assembly);
    // Walk to the machine station, asking each station for its label.
    let current:CodeCreation = first;
    for (let index = 0;index < 2;index++) {
      let next:CodeCreation|undefined;
      if (current.board) {
        const boardId = current.board.id;
        workshop.hintCode(id,boardId);
        const answer = workshop.revealCode(id,boardId).steps.at(-1)!.observation;
        next = workshop.guessCode(id,boardId,answer).nextStation;
      } else {
        const boardId = current.assembly!.id!;
        workshop.hintAssembly(id,boardId);
        const placement = workshop.revealAssembly(id,boardId).steps.at(-1)!.placement!;
        next = workshop.guessAssembly(id,boardId,placement.map(label => current.assembly!.pieces.find(piece => piece.label === label)!.id)).nextStation;
      }
      assert.ok(next);
      assertHonest(`trial station ${index + 2}`,next,stub,'code-generated');
      current = next;
    }
    assert.ok(current.readyToken);
    assert.ok(checksOf(current).has('blind-solver'),'the exit machine was played by a blind solver');
    const opened = workshop.dispatch(id,snapshot.game.scene.id,{type:'open',readyToken:current.readyToken});
    assert.equal(opened.game.provenance,'code-generated');
  } finally {workshop.shutdown();}
});

test('a player idea is ai-designed, a player machine and teaser are player-supplied, and a machine never claims a designer', async () => {
  {
    const {stub,workshop,id,snapshot} = freshWorkshop();
    workshop.dispatch(id,snapshot.game.scene.id,{type:'mechanic',mechanic:'hybrid'});
    try {
      const idea = await workshop.challenge(id,{mode:'idea',prompt:'a clockwork lighthouse'},signal());
      assert.equal(idea.status,'verified');
      assertHonest('idea',idea,stub,'ai-designed');
      assert.deepEqual([...checksOf(idea)].sort(),['blind-solver','engine']);
      const opened = workshop.dispatch(id,snapshot.game.scene.id,{type:'open',readyToken:idea.readyToken!});
      assert.equal(opened.game.provenance,'ai-designed');
      assert.equal(opened.game.source,'generated');
    } finally {workshop.shutdown();}
  }
  {
    const {stub,workshop,id,snapshot} = freshWorkshop();
    try {
      const uploaded = await workshop.challenge(id,{mode:'machine',spec:hybridFixture},signal());
      assert.equal(uploaded.status,'verified');
      assertHonest('machine',uploaded,stub,'player-supplied');
      assert.equal(stub.roles().designer ?? 0,0,'nothing was designed for an uploaded machine');
      const opened = workshop.dispatch(id,snapshot.game.scene.id,{type:'open',readyToken:uploaded.readyToken!});
      assert.equal(opened.game.provenance,'player-supplied');
    } finally {workshop.shutdown();}
  }
  {
    const {stub,workshop,id} = freshWorkshop();
    try {
      const teaser:ChallengeResult = await workshop.challenge(id,{mode:'teaser',prompt:'What is the secret?',answer:'the secret'},signal());
      assert.equal(teaser.status,'verified');
      assertHonest('teaser',teaser,stub,'player-supplied');
      assert.deepEqual(teaser.verifiedBy,['blind-solver']);
    } finally {workshop.shutdown();}
  }
});

test('the background queue path labels its machine ai-designed only with a designer call', async () => {
  const stub = counting();
  const workshop = new Workshop({transport:stub});
  const {id,snapshot} = workshop.session();
  try {
    workshop.dispatch(id,snapshot.game.scene.id,{type:'mechanic',mechanic:'hybrid'});
    let view = workshop.dispatch(id,snapshot.game.scene.id,{type:'prepare'});
    for (let tick = 0;tick < 200 && view.queue.status !== 'ready';tick++) {await setImmediate();view = workshop.view(id);}
    assert.equal(view.queue.status,'ready');
    assert.equal(view.game.provenance,'starter','the machine on the bench is still the hand-written starter');
    const opened = workshop.dispatch(id,view.game.scene.id,{type:'open',readyToken:view.queue.readyToken!});
    assert.equal(opened.game.provenance,'ai-designed');
    assert.deepEqual([...checksOf(opened.game)].sort(),['blind-solver','engine']);
    assert.ok(stub.designed > 0);
    assert.equal(stub.untagged(),0);
  } finally {workshop.shutdown();}
});

// ---------------------------------------------------------------------------------------------
// Hand-written content is always labelled as such, live or offline
// ---------------------------------------------------------------------------------------------
test('offline mode labels everything starter, workshop-bank or practice and spends no model calls', async () => {
  const library = new Workshop();
  const {id,snapshot} = library.session();
  assert.equal(snapshot.mode,'library');
  assert.equal(snapshot.game.provenance,'starter');
  assert.deepEqual(snapshot.game.verifiedBy,['engine']);
  const opened = library.dispatch(id,snapshot.game.scene.id,{type:'open',readyToken:snapshot.queue.readyToken!});
  assert.equal(opened.game.provenance,'starter');
  const logic = library.practiceLogic(id);
  const liars = library.practiceLiars(id);
  for (const made of [logic,liars]) {
    assert.equal(made.provenance,'practice');
    assert.equal(made.modelCalls,0);
    assert.ok(made.verifiedBy?.includes('engine'));
    assert.match(made.summary,/hand-written/);
  }
  await assert.rejects(() => library.createCode(id,signal(),false,'hard','logic'),{status:503});
  library.shutdown();

  const banked = new Workshop({puzzleBank});
  const session = banked.session();
  assert.equal(session.snapshot.game.provenance,'starter');
  const first = banked.dispatch(session.id,session.snapshot.game.scene.id,{type:'open',readyToken:session.snapshot.queue.readyToken!});
  assert.equal(first.game.provenance,'workshop-bank');
  assert.equal(first.game.source,'seed');
  const calibrated = new Workshop({puzzleBank}).session();
  assert.equal(calibrated.snapshot.game.provenance,'starter');
  banked.shutdown();
});

test('live mode never returns hand-written content without saying so', async () => {
  const stub = counting();
  const workshop = new Workshop({transport:stub,puzzleBank,automaticGeneration:false});
  const {id,snapshot} = workshop.session();
  try {
    assert.equal(snapshot.mode,'live');
    assert.equal(snapshot.game.provenance,'starter','the first puzzle on load is a hand-written starter');
    const calibrated = workshop.dispatch(id,snapshot.game.scene.id,{type:'calibrate',profile:{mechanic:'routing',pace:'expert'}});
    assert.equal(calibrated.game.provenance,'starter','the Puzzle Start swap is a hand-written starter');
    const bankOpen = workshop.dispatch(id,calibrated.game.scene.id,{type:'open',readyToken:calibrated.queue.readyToken!});
    assert.equal(bankOpen.game.provenance,'workshop-bank');
    const fallback = workshop.readyBankPuzzle(id,'hard');
    assert.equal(fallback.source,'bank');
    assert.ok(fallback.provenance === 'workshop-bank' || fallback.provenance === 'starter');
    assert.equal(fallback.modelCalls,0);
    const opened = workshop.dispatch(id,bankOpen.game.scene.id,{type:'open',readyToken:fallback.readyToken!});
    assert.equal(opened.game.provenance,fallback.provenance);
    assert.equal(opened.game.source,'seed','the legacy source says seed: the badge must use provenance');
    assert.equal((workshop.practiceLogic(id)).provenance,'practice');
    assert.equal((workshop.practiceLiars(id)).provenance,'practice');
    assert.equal(stub.requests.length,0,'none of the hand-written paths made a model call');
  } finally {workshop.shutdown();}
});

// ---------------------------------------------------------------------------------------------
// The mapping itself
// ---------------------------------------------------------------------------------------------
test('ai-designed needs a designer call; verifiedBy follows the roles that ran', () => {
  const noDesigner = generatedOrigin('designed',{themer:1,'tool-solver':3});
  assert.equal(noDesigner.provenance,'code-generated');
  assert.deepEqual(noDesigner.verifiedBy,['engine','tool-assisted-solver']);
  assert.equal(noDesigner.modelCalls,4);
  assert.equal(generatedOrigin('designed',{designer:2,solver:1}).provenance,'ai-designed');
  assert.equal(generatedOrigin('drawn',{designer:2,solver:1}).provenance,'code-generated');
  assert.equal(generatedOrigin('player-machine',{designer:1}).provenance,'player-supplied');
  assert.deepEqual(verifiedFrom({}),['engine']);
  assert.deepEqual(verifiedFrom({solver:1,reviewer:1},{secondVerifier:true}),['engine','second-verifier','blind-solver','reviewer']);
  assert.deepEqual(verifiedFrom({},{engine:false}),[]);
});

// ---------------------------------------------------------------------------------------------
// Repetition: 20 calls per code-drawn generator, and consecutive riddle calls
// ---------------------------------------------------------------------------------------------
test('20 consecutive code, assembly and movement boards are all different', async () => {
  const report:Record<string,{made:number;distinct:number}> = {};
  for (const [label,format,difficulty] of [['code','code','expert'],['assembly','assembly','hard'],['drift','drift','hard']] as const) {
    const stub = counting();
    let now = 0;
    const workshop = new Workshop({transport:stub,now:() => now});
    const {id} = workshop.session();
    const keys = new Set<string>();
    let made = 0;
    try {
      for (let index = 0;index < 20;index++) {
        now += 6_000;
        const board = await workshop.createCode(id,signal(),false,difficulty,format);
        if (board.status !== 'verified') continue;
        made++;
        keys.add(JSON.stringify(board.board?.clues ?? board.assembly?.clues ?? board.drift?.rows));
        assert.ok(board.provenance);
      }
    } finally {workshop.shutdown();}
    report[label] = {made,distinct:keys.size};
    assert.equal(made,20,`${label}: every call succeeded`);
    assert.equal(keys.size,made,`${label}: every board differs`);
  }
  console.log('PROVENANCE-DISTINCTNESS',JSON.stringify(report));
});

test('consecutive logic and liars requests never return the same riddle twice', async () => {
  for (const mode of ['logic','liars'] as const) {
    const stub = counting();
    stub.mode = mode;
    let now = 0;
    const workshop = new Workshop({transport:stub,now:() => now});
    const {id} = workshop.session();
    const titles:string[] = [];
    try {
      for (let index = 0;index < 8;index++) {
        now += 6_000;
        const made = await workshop.createCode(id,signal(),false,'hard',mode);
        if (made.status === 'verified') titles.push((made.logic ?? made.liars)!.title);
      }
    } finally {workshop.shutdown();}
    assert.ok(titles.length >= 5,`${mode}: the six scripted riddles were served`);
    assert.equal(new Set(titles).size,titles.length,`${mode}: no riddle repeated`);
  }
});

test('every pool.complete call site in server/ declares a model role', async () => {
  const {readdirSync,readFileSync} = await import('node:fs');
  const dir = new URL('../server/',import.meta.url);
  const missing:string[] = [];
  for (const file of readdirSync(dir).filter(name => name.endsWith('.ts') && name !== 'model.ts')) {
    const text = readFileSync(new URL(file,dir),'utf8');
    for (const match of text.matchAll(/pool\.complete\(/g)) {
      const window = text.slice(match.index,match.index + 240);
      if (!/role:\s*'(?:designer|themer|solver|tool-solver|coach|tutor|wording|reviewer)'/.test(window)) missing.push(`${file}:${text.slice(0,match.index).split('\n').length}`);
    }
  }
  assert.deepEqual(missing,[],'tag these model calls with a role (see ModelRole in server/model.ts)');
});
