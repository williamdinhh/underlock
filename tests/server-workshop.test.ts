import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setImmediate,setTimeout} from 'node:timers/promises';
import {once} from 'node:events';
import {createHttpApp} from '../server/http.ts';
import {createGame,validateSpec} from '../server/engine.ts';
import {hybridFixture,switchboard} from '../server/seeds.ts';
import {puzzleBank} from '../server/puzzle-bank.ts';
import {Workshop} from '../server/workshop.ts';
import {checkCandidateDraft,design,runCandidate,playtest} from '../server/agents.ts';
import {ModelBudget,ModelFailure,ModelPool} from '../server/model.ts';
import type {ModelMessage,ModelRequest,ModelResponse,ModelTransport} from '../server/model.ts';
import type {PuzzleSpec} from '../server/schema.ts';
import {beforeEach} from 'node:test';
import {processRecent} from '../server/variety.ts';
beforeEach(() => processRecent.clear());


const STARTER_MOVES = ['seat-amber','seat-cobalt','press','seat-cobalt','press'];
const HYBRID_MOVES = ['throw','feed','release'];
const REPORT = {inference:'A routed token seated in the receiver and unlocked the release.',
  evidence:['The lever swung toward the receiver.','The token is seated in the receiver.'],ambiguities:[]};
const SENTINEL = 'candidate_local_hidden_27K';
const MISSING_ACTION = 'unknown-control';

function hiddenFixture():PuzzleSpec {
  const draft = structuredClone(hybridFixture);
  draft.initial = SENTINEL;
  draft.nodes = draft.nodes.map((node) => ({
    ...node,
    id:node.id === 'neutral' ? SENTINEL : node.id,
    ...(node.moves ? {moves:Object.fromEntries(Object.entries(node.moves).map(([action,target]) => [action,target === 'neutral' ? SENTINEL : target]))} : {}),
  }));
  return draft;
}

function alternateHybrid():PuzzleSpec {
  const draft = structuredClone(hybridFixture);
  draft.title = 'Second Transfer Lock';
  draft.nodes[1].moves!.release = 'neutral';
  return draft;
}

function hardHybrid():PuzzleSpec {
  const draft = alternateHybrid();
  draft.title = 'Hard Transfer Lock';
  draft.difficulty = 'hard';
  const latched = draft.nodes.find(({id}) => id === 'latched')!;
  latched.moves!.release = 'armed';
  draft.nodes.push({
    id:'armed',signals:{route:1,coin:1,slot:2},
    moves:{release:'release'},message:'The token is secured and the release is armed.',
  });
  return draft;
}

function alternateRouting(difficulty:'medium'|'hard'):PuzzleSpec {
  const draft = structuredClone(switchboard);
  draft.title = 'Relay Junction';
  draft.difficulty = difficulty;
  draft.nodes[3].moves!['route-east'] = 'east';
  return draft;
}

function assistant(value:unknown):ModelResponse {
  return {message:{role:'assistant',content:JSON.stringify(value)}};
}

function tools(...calls:{name:string;args?:object}[]):ModelResponse {
  return {message:{role:'assistant',content:null,tool_calls:calls.map(({name,args},index) => ({
    id:`fixture-${index}`,type:'function',function:{name,arguments:JSON.stringify(args ?? {})},
  }))}};
}

function act(actionId:string):{name:string;args:{actionId:string}} {return {name:'act',args:{actionId}};}

function blindSuccess(request:ModelRequest):ModelResponse {
  if (!request.tools) {
    const last = request.messages.findLast((message) => message.role === 'tool');
    const observed = last ? JSON.parse(last.content ?? '{}') : {};
    return assistant({...REPORT,evidence:observed.observation?.message ? [observed.observation.message] : []});
  }
  const initial = JSON.parse(request.messages[1].content ?? '{}') as {scene:{title:string}};
  const sequence = initial.scene.title === 'Relay Junction' ? ['route-west','send','route-east','send'] :
    initial.scene.title === 'Hard Transfer Lock' ? [...HYBRID_MOVES,'release'] : HYBRID_MOVES;
  // Bundled tool calls are allowed by the provider but must execute in order.
  return tools(...sequence.map(act));
}

function isDesigner(request:ModelRequest):boolean {
  return request.messages[0].content?.startsWith('You design') ?? false;
}

function fake(handler:(request:ModelRequest,signal:AbortSignal)=>ModelResponse|Promise<ModelResponse>):ModelTransport {
  return {model:'test-double',complete:(request,signal) => Promise.resolve(handler(request,signal))};
}

function designerInput(request:ModelRequest) {
  return JSON.parse(request.messages[1].content ?? '{}') as {
    brief:{mechanic:string;difficulty:'medium'|'hard'};ownDraft?:unknown;validationFindings?:string[];
  };
}

function deferred<T>() {
  let resolve!:(value:T)=>void;
  const promise = new Promise<T>((done) => {resolve = done;});
  return {promise,resolve};
}

async function until(condition:()=>boolean):Promise<void> {
  for (let index=0;index<100;index++) {
    if (condition()) return;
    await setImmediate();
  }
  throw Error('Scheduled barrier did not reach its expected state.');
}

test('the expert bank serves instantly and stays playable through rejected background generation',async () => {
  const response = deferred<ModelResponse>();
  let calls = 0;
  const transport = fake(() => {calls++; return response.promise;});
  const workshop = new Workshop({transport,puzzleBank});
  try {
    const {id,snapshot} = workshop.session();
    let current = snapshot;
    const open = () => {
      assert.equal(current.queue.availableSource,'bank');
      assert.ok(current.queue.readyToken);
      current = workshop.dispatch(id,current.game.scene.id,{type:'open',readyToken:current.queue.readyToken});
      return current.game.scene.title;
    };
    const titles = new Set([open(),open(),open()]);
    assert.equal(titles.size,3);
    assert.equal(current.game.difficulty,'expert');
    assert.equal(current.queue.bankRemaining,0);
    const token = current.queue.readyToken;
    const actionId = current.game.scene.actions[0].id;
    const act = () => {current = workshop.dispatch(id,current.game.scene.id,{type:'action',actionId});};
    for (let turn=0;turn<4;turn++) act();
    assert.equal(calls,0);
    assert.equal(workshop.view(id).queue.background,undefined);
    act();
    await until(() => calls === 1);
    assert.equal(current.queue.background?.status,'generating');
    assert.equal(current.queue.readyToken,token);
    act();
    assert.equal(calls,1);
    response.resolve(assistant({}));
    await until(() => workshop.view(id).queue.background?.status === 'unavailable');
    current = workshop.view(id);
    assert.equal(current.queue.readyToken,token);
    assert.equal(current.queue.status,'ready');
    assert.ok(!titles.has(open()));
  } finally {
    workshop.shutdown();
  }
});

test('invalid design revisions are candidate-local; actual blind wire messages and denied tools stay public',async () => {
  const first = hiddenFixture();
  first.nodes[0].moves!.feed = 'nonexistent_hidden_target';
  const valid = hiddenFixture();
  const observed:ModelRequest[] = [];
  const transport = fake((request) => {
    observed.push(JSON.parse(JSON.stringify(request)) as ModelRequest);
    if (isDesigner(request)) return assistant(designerInput(request).ownDraft ? valid : first);
    if (request.messages.length === 2) return tools(
      {name:'read_file',args:{path:'tests/private-answers.json'}},
      {name:'write_file',args:{path:'tests/private-answers.json',content:'overwrite'}},
      {name:'candidate_spec',args:{id:'fictional-probe'}},act(MISSING_ACTION),{name:'inspect'},...HYBRID_MOVES.map(act),
    );
    return assistant(REPORT);
  });
  const budget = new ModelBudget({maxCalls:20,timeoutMs:2_000});
  try {
    const result = await runCandidate({budget,pool:new ModelPool(),transport},{difficulty:'medium',mechanic:'hybrid'});
    assert.equal(result.status,'accepted');
    assert.equal(result.revised,true);
    assert.equal(result.accepted?.hybridWitness,true);
    assert.equal(observed.filter(isDesigner).length,2);
    assert.equal(result.diagnostics[0].stage,'validation');
    assert.equal(result.diagnostics[0].code,'invalid');
    assert.equal(JSON.stringify(result.diagnostics).includes(SENTINEL),false);
    assert.equal(JSON.stringify(result.diagnostics).includes('nonexistent_hidden_target'),false);
    const [initialDesign,revision] = observed.filter(isDesigner);
    assert.equal(initialDesign.tools,undefined);
    assert.equal(revision.tools,undefined);
    assert.equal(JSON.stringify(initialDesign).includes(SENTINEL),false);
    assert.equal(JSON.stringify(designerInput(revision).ownDraft).includes(SENTINEL),true);
    assert.ok(designerInput(revision).validationFindings?.length);
    const blind = observed.filter((request) => !isDesigner(request));
    assert.equal(JSON.stringify(blind).includes(SENTINEL),false);
    const messages = blind.at(-1)?.messages ?? [];
    const wireResponses = messages.filter((message) => message.role === 'tool');
    assert.equal(JSON.stringify(wireResponses).includes(SENTINEL),false);
    assert.equal(JSON.stringify(wireResponses).includes('nonexistent_hidden_target'),false);
    for (const response of wireResponses.slice(0,4)) {
      assert.deepEqual(JSON.parse(response.content),{error:'Tool unavailable or invalid arguments.'});
    }
    const assistantMsg = messages.find((message) => message.role === 'assistant');
    assert.equal(assistantMsg?.tool_calls?.length,wireResponses.length);
    assert.deepEqual(assistantMsg?.tool_calls?.map(({id}) => id),wireResponses.map(({tool_call_id}) => tool_call_id));
    assert.deepEqual(blind[0].tools?.map(({function:{name}}) => name),['inspect','act','reset']);
    assert.equal(blind.at(-1)?.tools,undefined,'final report cannot issue more tools');
    const browser = createGame(valid);
    for (const action of HYBRID_MOVES) browser.act(action);
    assert.deepEqual(JSON.parse(wireResponses.at(-1)!.content),{
      observation:browser.inspect().observation,actionsTaken:browser.inspect().actionsTaken,
    });
  } finally {budget.dispose();}
});

test('blind sessions are fresh across revision and a report alone cannot pass',async () => {
  let sessions = 0;
  let secondInitialMessages:ModelMessage[] = [];
  const transport = fake((request) => {
    if (isDesigner(request)) return assistant(hiddenFixture());
    if (request.messages.length === 2) {
      sessions++;
      if (sessions === 1) return assistant(REPORT);
      secondInitialMessages = request.messages;
    }
    return blindSuccess(request);
  });
  const budget = new ModelBudget({maxCalls:15,timeoutMs:2_000});
  try {
    const result = await runCandidate({budget,pool:new ModelPool(),transport},{difficulty:'medium',mechanic:'hybrid'});
    assert.equal(result.revised,true);
    assert.equal(result.accepted?.blindActions,3);
    assert.equal(sessions,2);
    assert.equal(secondInitialMessages.length,2);
    assert.equal(JSON.stringify(secondInitialMessages).includes(REPORT.inference),false);
  } finally {budget.dispose();}
});

test('live role routing gives routine blind testing to Haiku',async () => {
  const primary = fake((request) => {
    assert.ok(isDesigner(request));
    return assistant(hiddenFixture());
  });
  const haiku = fake((request) => {
    assert.ok(!isDesigner(request));
    assert.ok(!JSON.stringify(request).includes(SENTINEL));
    return blindSuccess(request);
  });
  const budget = new ModelBudget({maxCalls:6,timeoutMs:1000});
  try {
    const result = await runCandidate({budget,pool:new ModelPool(),transport:primary},{difficulty:'medium',mechanic:'hybrid'},
      {routing:{playtestTransport:haiku}});
    assert.equal(result.status,'accepted');
    assert.equal(budget.stats.calls,3);
  } finally {budget.dispose();}
});

test('a rejected Haiku model falls back to a fresh blind session using the same job budget',async () => {
  let fastSession:string | undefined;
  let primarySessions = 0;
  const primary = fake((request) => {
    if (isDesigner(request)) return assistant(hiddenFixture());
    if (request.messages.length === 2) {
      primarySessions++;
      const {scene} = JSON.parse(request.messages[1].content ?? '{}');
      assert.notEqual(scene.id,fastSession);
    }
    assert.ok(!JSON.stringify(request).includes(SENTINEL));
    return blindSuccess(request);
  });
  const haiku = fake((request) => {
    fastSession = JSON.parse(request.messages[1].content ?? '{}').scene.id;
    throw new ModelFailure('provider');
  });
  const budget = new ModelBudget({maxCalls:4,timeoutMs:1000});
  try {
    const result = await runCandidate({budget,pool:new ModelPool(),transport:primary},{difficulty:'medium',mechanic:'hybrid'},
      {routing:{playtestTransport:haiku}});
    assert.equal(result.status,'accepted');
    assert.ok(fastSession);
    assert.equal(primarySessions,1);
    assert.equal(budget.stats.calls,4);
  } finally {budget.dispose();}
});

test('the primary blind retry is limited to one per candidate across revision',async () => {
  let primaryBlindRuns = 0;
  let fastBlindRuns = 0;
  const primary = fake((request) => {
    if (isDesigner(request)) return assistant(hiddenFixture());
    primaryBlindRuns++;
    return assistant({});
  });
  const haiku = fake(() => {
    fastBlindRuns++;
    return assistant({});
  });
  const budget = new ModelBudget({maxCalls:10,timeoutMs:1000});
  try {
    const result = await runCandidate({budget,pool:new ModelPool(),transport:primary},{difficulty:'medium',mechanic:'hybrid'},
      {routing:{playtestTransport:haiku}});
    assert.equal(result.status,'rejected');
    assert.equal(result.revised,true);
    assert.equal(primaryBlindRuns,1);
    assert.equal(fastBlindRuns,2);
  } finally {budget.dispose();}
});

test('the opt-in complex model is used only for a hard hybrid revision after blind failure',async () => {
  const brief = {difficulty:'hard',mechanic:'hybrid'} as const;
  const failed = hardHybrid();
  const revised = {...hardHybrid(),title:'Revised Transfer Lock'};
  let complexCalls = 0;
  const primary = fake((request) => {
    if (isDesigner(request)) {
      assert.equal(designerInput(request).ownDraft,undefined,'only the initial design goes to primary');
      return assistant(failed);
    }
    const {scene} = JSON.parse(request.messages[1].content ?? '{}');
    if (scene.title === failed.title) return assistant({});
    if (request.tools) return tools(...[...HYBRID_MOVES,'release'].map(act));
    return blindSuccess(request);
  });
  const complex = fake((request) => {
    complexCalls++;
    assert.ok(isDesigner(request));
    assert.deepEqual(designerInput(request).ownDraft,failed);
    assert.ok(designerInput(request).validationFindings?.length);
    return assistant(revised);
  });
  const budget = new ModelBudget({maxCalls:6,timeoutMs:1000});
  try {
    const result = await runCandidate({budget,pool:new ModelPool(),transport:primary},brief,
      {routing:{complexRevisionTransport:complex}});
    assert.equal(result.status,'accepted');
    assert.equal(result.revised,true);
    assert.equal(complexCalls,1);
  } finally {budget.dispose();}
});

test('malformed drafts use one revision and transport failures do not masquerade as designs',async () => {
  let calls = 0;
  const context = {
    budget:new ModelBudget({maxCalls:6,timeoutMs:2_000}),pool:new ModelPool(),
    transport:fake(() => {calls++; return {message:{role:'assistant',content:'{broken'}};}),
  };
  try {
    const result = await runCandidate(context,{difficulty:'medium',mechanic:'hybrid'});
    assert.equal(result.status,'rejected');
    assert.equal(result.revised,true);
    assert.equal(calls,2);
    const unavailable = await runCandidate({...context,transport:fake(() => {throw Error('fixture-secret');})},
      {difficulty:'medium',mechanic:'hybrid'});
    assert.equal(unavailable.status,'unavailable');
    assert.equal(unavailable.revised,false);
  } finally {context.budget.dispose();}
});

test('playtest cannot bypass tool and action budgets in a multi-call reply',async () => {
  const transport = fake((request) => request.tools ? tools(...HYBRID_MOVES.map(act)) : assistant(REPORT));
  const budget = new ModelBudget({maxCalls:6,timeoutMs:2_000});
  try {
    const result = await playtest({budget,pool:new ModelPool(),transport},hybridFixture,{maxActions:2,maxTurns:3,maxResets:0});
    assert.equal(result.actions,2);
    assert.equal(result.solved,false);
    assert.equal(result.passed,false);
    assert.equal(result.reason,'tool-budget');
  } finally {budget.dispose();}
});

test('solving starts preparation once and leaves the solved machine open until the player advances',async () => {
  const draft = deferred<ModelResponse>();
  let designs = 0;
  const transport = fake((request) => {
    if (!isDesigner(request)) return blindSuccess(request);
    return ++designs === 1 ? draft.promise : assistant(alternateRouting('medium'));
  });
  const workshop = new Workshop({transport});
  const {id,snapshot} = workshop.session();
  const puzzle = snapshot.game.scene.id;
  try {
    assert.equal(snapshot.queue.status,'idle');
    for (const actionId of STARTER_MOVES.slice(0,-1)) {
      assert.equal(workshop.dispatch(id,puzzle,{type:'action',actionId}).queue.status,'idle');
    }
    const finalAction = STARTER_MOVES.at(-1)!;
    const solved = workshop.dispatch(id,puzzle,{type:'action',actionId:finalAction});
    assert.equal(solved.game.observation.solved,true);
    assert.equal(solved.queue.status,'generating');
    workshop.dispatch(id,puzzle,{type:'action',actionId:finalAction});
    workshop.dispatch(id,puzzle,{type:'prepare'});
    await until(() => designs === 1);
    draft.resolve(assistant(alternateHybrid()));
    await until(() => workshop.view(id).queue.status === 'ready');
    const ready = workshop.view(id);
    assert.equal(ready.game.scene.id,puzzle);
    assert.equal(ready.game.observation.solved,true);
    assert.equal(designs,1);
    const opened = workshop.dispatch(id,puzzle,{type:'open',readyToken:ready.queue.readyToken!});
    assert.notEqual(opened.game.scene.id,puzzle);
    assert.equal(opened.game.observation.solved,false);
  } finally {workshop.shutdown();draft.resolve(assistant(alternateHybrid()));}
});

test('solving after a generation failure leaves retry under player control',async () => {
  let designs = 0;
  const transport = fake(() => { designs++; throw new ModelFailure('provider'); });
  const workshop = new Workshop({transport});
  const {id,snapshot} = workshop.session();
  const puzzle = snapshot.game.scene.id;
  try {
    workshop.dispatch(id,puzzle,{type:'prepare'});
    await until(() => workshop.view(id).queue.status === 'unavailable');
    for (const actionId of STARTER_MOVES) workshop.dispatch(id,puzzle,{type:'action',actionId});
    await setImmediate();
    assert.equal(workshop.view(id).game.observation.solved,true);
    assert.equal(workshop.view(id).queue.status,'unavailable');
    assert.equal(designs,1);
    workshop.dispatch(id,puzzle,{type:'retry'});
    await until(() => designs === 2);
  } finally {workshop.shutdown();}
});

test('parallel candidate race, a late completion, delayed prepare, and replay open keep one slot and one backfill',async () => {
  const first = deferred<ModelResponse>();
  const second = deferred<ModelResponse>();
  let designs = 0;
  let blind = 0;
  const transport = fake((request) => {
    if (isDesigner(request)) {
      if (++designs === 1) return first.promise;
      if (designs === 2) return second.promise;
      return assistant(alternateRouting('medium'));
    }
    if (request.messages.length === 2) blind++;
    return blindSuccess(request);
  });
  const workshop = new Workshop({transport,batchSize:2});
  const {id,snapshot} = workshop.session();
  const puzzle = snapshot.game.scene.id;
  try {
    workshop.dispatch(id,puzzle,{type:'prepare'});
    workshop.dispatch(id,puzzle,{type:'prepare'});
    await until(() => designs === 2);
    const played = workshop.dispatch(id,puzzle,{type:'action',actionId:'seat-amber'});
    assert.equal(played.game.actionsTaken,1,'play stays responsive during candidate work');
    for (const actionId of STARTER_MOVES.slice(1)) workshop.dispatch(id,puzzle,{type:'action',actionId});
    assert.equal(workshop.view(id).game.observation.solved,true);
    assert.equal(workshop.view(id).queue.status,'generating');
    await setImmediate();
    assert.equal(designs,2,'solving reuses the current generation batch');
    second.resolve(assistant(alternateHybrid()));
    await until(() => workshop.view(id).queue.status === 'ready');
    const ready = workshop.view(id);
    first.resolve(assistant(hiddenFixture()));
    await setImmediate();
    assert.equal(blind,1,'the late candidate never dispatches blind play');
    assert.equal(JSON.stringify(ready).includes('rerouted'),false,'next puzzle is not exposed');
    assert.equal(workshop.dispatch(id,puzzle,{type:'prepare'}).game.scene.id,puzzle);
    assert.equal(workshop.view(id).queue.readyToken,ready.queue.readyToken);
    const opened = workshop.dispatch(id,puzzle,{type:'open',readyToken:ready.queue.readyToken!});
    assert.equal(opened.game.scene.title,'Second Transfer Lock');
    assert.equal(opened.game.source,'generated');
    assert.throws(() => workshop.dispatch(id,puzzle,{type:'open',readyToken:ready.queue.readyToken!}),{status:409});
    await until(() => workshop.view(id).queue.status === 'ready');
    assert.ok(designs >= 3 && designs <= 4,'only one backfill batch');
  } finally {workshop.shutdown();first.resolve(assistant(hiddenFixture()));second.resolve(assistant(alternateHybrid()));}
});

test('parallel drafts share one generation usage budget',async () => {
  const jobCalls:number[] = [];
  const workshop = new Workshop({batchSize:2,
    transport:fake(() => ({message:{role:'assistant',content:'malformed'}})),
    onUsage:stats => jobCalls.push(stats.calls),
  });
  try {
    const {id,snapshot} = workshop.session();
    workshop.dispatch(id,snapshot.game.scene.id,{type:'prepare'});
    await until(() => workshop.view(id).queue.status === 'unavailable');
    assert.deepEqual(jobCalls,[4],'both initial drafts and both revisions are counted in one budget');
  } finally {workshop.shutdown();}
});

test('changed difficulty cancels old jobs and a failed sibling does not block a valid sibling',async () => {
  const first = deferred<ModelResponse>();
  const requested: string[] = [];
  let hardDesigns = 0;
  const transport = fake((request) => {
    if (!isDesigner(request)) return blindSuccess(request);
    const {brief} = designerInput(request);
    requested.push(brief.difficulty);
    if (brief.difficulty === 'medium') return first.promise;
    if (++hardDesigns === 1) return {message:{role:'assistant',content:'malformed'}};
    return assistant(hardHybrid());
  });
  const workshop = new Workshop({transport,batchSize:2});
  const {id,snapshot} = workshop.session();
  const puzzle = snapshot.game.scene.id;
  try {
    workshop.dispatch(id,puzzle,{type:'prepare'});
    await until(() => requested.length === 2);
    workshop.dispatch(id,puzzle,{type:'difficulty',direction:'harder'});
    assert.equal(workshop.view(id).queue.nextDifficulty,'hard');
    assert.deepEqual(requested,['medium','medium'],'aborted, unsettled work still owns both permits');
    first.resolve(assistant(hiddenFixture()));
    await until(() => workshop.view(id).queue.status === 'ready');
    assert.equal(workshop.view(id).queue.nextDifficulty,'hard');
    const readyToken = workshop.view(id).queue.readyToken!;
    assert.equal(workshop.dispatch(id,puzzle,{type:'open',readyToken}).game.difficulty,'hard');
    assert.ok(requested.includes('hard'));
  } finally {workshop.shutdown();first.resolve(assistant(hiddenFixture()));}
});

test('changing puzzle type only replaces queued work when the generation brief changes',async () => {
  const delayed = deferred<ModelResponse>();
  const requested:string[] = [];
  let firstSignal:AbortSignal|undefined;
  const transport = fake((request,signal) => {
    if (!isDesigner(request)) return blindSuccess(request);
    const {brief:{mechanic}} = designerInput(request);
    requested.push(mechanic);
    if (requested.length === 1) {
      firstSignal = signal;
      return delayed.promise;
    }
    return assistant(mechanic === 'routing' ? alternateRouting('medium') : alternateHybrid());
  });
  const workshop = new Workshop({transport});
  const {id,snapshot} = workshop.session();
  const puzzleId = snapshot.game.scene.id;
  const other = workshop.session();
  try {
    assert.equal(snapshot.queue.mechanicPreference,'mix');
    workshop.dispatch(id,puzzleId,{type:'prepare'});
    await until(() => requested.length === 1);
    assert.equal(snapshot.queue.nextMechanic,'hybrid');
    const same = workshop.dispatch(id,puzzleId,{type:'mechanic',mechanic:'hybrid'});
    assert.equal(same.queue.mechanicPreference,'hybrid');
    assert.equal(firstSignal?.aborted,false,'explicitly choosing the same effective mechanic keeps the in-flight job');

    const changed = workshop.dispatch(id,puzzleId,{type:'mechanic',mechanic:'routing'});
    assert.equal(firstSignal?.aborted,true);
    assert.equal(changed.queue.status,'generating');
    assert.equal(changed.queue.nextMechanic,'routing');
    assert.equal(changed.game.scene.id,puzzleId);
    assert.equal(workshop.session(id).snapshot.queue.mechanicPreference,'routing');
    assert.equal(workshop.view(other.id).queue.mechanicPreference,'mix');
    await until(() => workshop.view(id).queue.status === 'ready');
    const previousReady = workshop.view(id).queue.readyToken!;
    assert.deepEqual(requested,['hybrid','routing']);

    delayed.resolve(assistant(hiddenFixture()));
    await setImmediate();
    assert.equal(workshop.view(id).queue.readyToken,previousReady,'obsolete generation cannot replace a ready candidate');
    const mixed = workshop.dispatch(id,puzzleId,{type:'mechanic',mechanic:'mix'});
    assert.equal(mixed.queue.nextMechanic,'hybrid');
    assert.equal(mixed.queue.mechanicPreference,'mix');
    assert.throws(() => workshop.dispatch(id,puzzleId,{type:'open',readyToken:previousReady}),{status:409});
    await until(() => workshop.view(id).queue.status === 'ready');
    assert.deepEqual(requested,['hybrid','routing','hybrid']);
  } finally {workshop.shutdown();delayed.resolve(assistant(hiddenFixture()));}
});

test('a player can return to adaptive difficulty after a manual override',() => {
  const workshop = new Workshop({transport:fake(() => assistant(alternateHybrid()))});
  try {
    const {id,snapshot} = workshop.session();
    const puzzleId = snapshot.game.scene.id;
    assert.equal(snapshot.queue.difficultyMode,'adaptive');
    const manual = workshop.dispatch(id,puzzleId,{type:'difficulty',direction:'harder'}).queue;
    assert.equal(manual.nextDifficulty,'hard');
    assert.equal(manual.difficultyMode,'manual');
    const adaptive = workshop.dispatch(id,puzzleId,{type:'difficulty',direction:'adaptive'}).queue;
    assert.equal(adaptive.nextDifficulty,'medium');
    assert.equal(adaptive.difficultyMode,'adaptive');
    assert.equal(adaptive.status,'idle');
  } finally {workshop.shutdown();}
});

test('calibration chooses a playable starter and never replaces an in-progress game',() => {
  const workshop = new Workshop();
  try {
    const {id,snapshot} = workshop.session();
    const initial = workshop.dispatch(id,snapshot.game.scene.id,{type:'calibrate',profile:{mechanic:'sequence',pace:'master'}});
    assert.equal(initial.calibrated,true);
    assert.equal(initial.game.difficulty,'expert');
    assert.notEqual(initial.game.scene.id,snapshot.game.scene.id);
    const actionId = initial.game.scene.actions[0].id;
    workshop.dispatch(id,initial.game.scene.id,{type:'action',actionId});
    const recalibrated = workshop.dispatch(id,initial.game.scene.id,{type:'calibrate',profile:{mechanic:'balance',pace:'guided'}});
    assert.equal(recalibrated.game.scene.id,initial.game.scene.id);
    assert.equal(recalibrated.game.actionsTaken,1);
  } finally {workshop.shutdown();}
});

test('the favorite comes up first, then the queue varies after two puzzles in that family',async () => {
  const briefs:{mechanic:string;theme?:string}[] = [];
  const workshop = new Workshop({transport:fake(request => {
    if (!isDesigner(request)) return blindSuccess(request);
    const {brief} = designerInput(request);
    briefs.push(brief);
    return assistant(brief.mechanic === 'routing' ? alternateRouting('medium') : alternateHybrid());
  })});
  try {
    const {id,snapshot} = workshop.session();
    const starter = workshop.dispatch(id,snapshot.game.scene.id,{type:'calibrate',profile:{mechanic:'routing',pace:'balanced'}});
    assert.equal(starter.game.scene.title,switchboard.title);
    assert.equal(starter.queue.nextMechanic,'routing');
    workshop.dispatch(id,starter.game.scene.id,{type:'prepare'});
    await until(() => workshop.view(id).queue.status === 'ready');
    const ready = workshop.view(id).queue.readyToken!;
    const opened = workshop.dispatch(id,starter.game.scene.id,{type:'open',readyToken:ready});
    assert.equal(opened.queue.mechanicPreference,'routing');
    assert.notEqual(opened.queue.nextMechanic,'routing');
    await until(() => briefs.length > 1);
    assert(briefs[0].theme);
    assert(briefs[1].theme);
    assert.notEqual(briefs[0].theme,briefs[1].theme);
  } finally {workshop.shutdown();}
});

test('isolated rooms compete for a structurally duplicate result and derive progress from repeated solves',async () => {
  const transport = fake((request) => {
    if (!isDesigner(request)) return blindSuccess(request);
    const {brief} = designerInput(request);
    return assistant(brief.mechanic === 'routing' ? alternateRouting(brief.difficulty) : hiddenFixture());
  });
  const workshop = new Workshop({transport});
  const roomA = workshop.session();
  const roomB = workshop.session();
  const puzzleA = roomA.snapshot.game.scene.id;
  const puzzleB = roomB.snapshot.game.scene.id;
  try {
    assert.notEqual(puzzleA,puzzleB);
    assert.throws(() => workshop.dispatch(roomB.id,puzzleA,{type:'reset'}),{status:409});
    for (const actionId of STARTER_MOVES) workshop.dispatch(roomA.id,puzzleA,{type:'action',actionId});
    assert.equal(workshop.view(roomB.id).game.observation.solved,false);
    assert.equal(workshop.view(roomA.id).queue.nextDifficulty,'medium','one efficient solve is not enough');
    workshop.dispatch(roomA.id,puzzleA,{type:'prepare'});
    workshop.dispatch(roomB.id,puzzleB,{type:'prepare'});
    await until(() => [roomA,roomB].every(({id}) => ['ready','unavailable'].includes(workshop.view(id).queue.status)));
    const results = [roomA,roomB].map(({id}) => workshop.view(id).queue.status).sort();
    assert.deepEqual(results,['ready','unavailable']);
    if (workshop.view(roomA.id).queue.status !== 'ready') {
      assert.fail('FIFO fixture expected room A to reach the same result first.');
    }
    const opened = workshop.dispatch(roomA.id,puzzleA,{type:'open',readyToken:workshop.view(roomA.id).queue.readyToken!});
    for (const actionId of HYBRID_MOVES) workshop.dispatch(roomA.id,opened.game.scene.id,{type:'action',actionId});
    assert.equal(workshop.view(roomA.id).queue.nextDifficulty,'hard','second efficient solve adjusts the unseen next mechanic');
    assert.equal(JSON.stringify(workshop.view(roomA.id)).includes(SENTINEL),false);
  } finally {workshop.shutdown();}
});

test('library HTTP session, sanitized payloads, malformed mutations, and replay isolation',async () => {
  const workshop = new Workshop();
  const server = createHttpApp(workshop);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const url = `http://127.0.0.1:${address.port}`;
  const post = (path:string,data:unknown,cookie='',origin=url) => fetch(url+path,{
    method:'POST',body:JSON.stringify(data),headers:{origin,cookie,'content-type':'application/json'},
  });
  try {
    const anon = await fetch(url+'/api/state');
    assert.equal(anon.status,401);
    const sessionA = await post('/api/session',{});
    const sessionB = await post('/api/session',{});
    assert.equal(sessionA.status,200);
    const rawCookie = sessionA.headers.get('set-cookie') ?? '';
    assert.match(rawCookie,/HttpOnly; SameSite=Strict/);
    const cookieA = rawCookie.split(';')[0];
    const cookieB = sessionB.headers.get('set-cookie')!.split(';')[0];
    const a = await sessionA.json() as ReturnType<Workshop['view']>;
    const b = await sessionB.json() as typeof a;
    assert.equal(a.mode,'library');
    assert.notEqual(a.game.scene.id,b.game.scene.id);
    assert.equal(JSON.stringify(a).includes('seated'),false);
    const puzzleId = a.game.scene.id;
    assert.equal((await post('/api/reset',{puzzleId},cookieB)).status,409);
    assert.equal((await post('/api/reset',{puzzleId},cookieA,'http://not-workshop.test')).status,403);
    assert.equal((await post('/api/action',{puzzleId,actionId:MISSING_ACTION},cookieA)).status,400);
    assert.equal((await post('/api/action',{puzzleId,actionId:'press',hidden:SENTINEL},cookieA)).status,400);
    assert.equal((await post('/api/mechanic',{puzzleId,mechanic:'other'},cookieA)).status,400);
    assert.equal((await post('/api/mechanic',{puzzleId,mechanic:'hybrid'},cookieB)).status,409);
    assert.equal((await post('/api/calibrate',{puzzleId,mechanic:'balance',pace:'master',predictsRoute:'yes'},cookieA)).status,400);
    assert.equal((await post('/api/calibrate',{puzzleId,mechanic:'balance',pace:'master',predictsRoute:true},cookieB)).status,409);
    const libraryPreference = await post('/api/mechanic',{puzzleId,mechanic:'sequence'},cookieA);
    assert.equal(libraryPreference.status,200);
    assert.equal((await libraryPreference.json() as typeof a).queue.mechanicPreference,undefined);
    assert.equal((await post('/api/action',{puzzleId,actionId:'x'.repeat(2100)},cookieA)).status,413);
    assert.equal((await fetch(url+'/api/action',{method:'POST',headers:{cookie:cookieA,'content-type':'application/json'},body:'{'})).status,400);
    assert.equal((await post('/api/action',{puzzleId,actionId:'seat-amber'},cookieA)).status,200);
    assert.equal((await post('/api/hint',{puzzleId},cookieA)).status,200);
    assert.equal((await post('/api/reset',{puzzleId},cookieA)).status,200);
    const afterReset = await fetch(url+'/api/state',{headers:{cookie:cookieA}}).then((r) => r.json()) as typeof a;
    assert.deepEqual(afterReset.game,a.game);
    assert.equal((await post('/api/prepare',{puzzleId},cookieA)).status,200);
    const opened = await post('/api/open',{puzzleId,readyToken:a.queue.readyToken},cookieA);
    assert.equal(opened.status,200);
    assert.equal((await opened.json() as typeof a).game.scene.title,switchboard.title);
    assert.equal((await post('/api/open',{puzzleId,readyToken:a.queue.readyToken},cookieA)).status,409);
    assert.equal((await post('/api/next-generated',{difficulty:'expert',fallback:true})).status,401);
    assert.equal((await post('/api/next-generated',{difficulty:'expert',fallback:false},cookieA)).status,400);
    const checked = await post('/api/next-generated',{difficulty:'expert',fallback:true},cookieA);
    assert.equal(checked.status,200);
    const bank = await checked.json();
    assert.equal(bank.status,'verified');
    assert.equal(bank.source,'bank');
    assert.equal((await post('/api/open',{puzzleId:b.game.scene.id,readyToken:bank.readyToken},cookieB)).status,409);
    const active = await fetch(url+'/api/state',{headers:{cookie:cookieA}}).then(r=>r.json()) as typeof a;
    assert.equal(active.game.scene.title,switchboard.title);
    const bankOpened = await post('/api/open',{puzzleId:active.game.scene.id,readyToken:bank.readyToken},cookieA);
    assert.equal(bankOpened.status,200);
    const bankGame = (await bankOpened.json() as typeof a).game;
    assert.equal(bankGame.source,'seed');
    assert.notEqual(bankGame.scene.title,switchboard.title);
    const denied = await fetch(url+'/server/seeds.ts');
    assert.equal(denied.status,404);
    assert.equal(JSON.stringify(await denied.json()).includes('PuzzleSpec'),false);
  } finally {
    workshop.shutdown();
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }
});

test('fixture graphs used by concurrency probes are real, not cosmetic duplicates',() => {
  const checks = [hybridFixture,alternateHybrid(),switchboard,alternateRouting('medium')].map(validateSpec);
  assert.ok(checks.every(({ok}) => ok));
  assert.equal(new Set(checks.flatMap((check) => check.ok ? [check.signature] : [])).size,4);
});

test('the LiteLLM JSON envelope permits only an entire bare object or one whole fenced object',async () => {
  const payload = JSON.stringify(hiddenFixture());
  for (const [content,valid] of [
    [payload,true],
    ['   \n```json\n'+payload+'\n```  ',true],
    ['```\r\n'+payload+'\r\n```',true],
    ['Here you go:\n```json\n'+payload+'\n```',false],
    ['```json\n'+payload+'\n```\nDone',false],
    ['```json\n'+payload+'\n```\n```\n{}\n```',false],
    ['```javascript\n'+payload+'\n```',false],
    ['```json\n[{}]\n```',false],
    ['```json\n{broken\n```',false],
  ] as const) {
    const budget = new ModelBudget({maxCalls:1,timeoutMs:500});
    try {
      const result = await design({budget,pool:new ModelPool(),transport:fake(() => ({
        message:{role:'assistant',content},
      }))},{mechanic:'hybrid',difficulty:'medium'});
      assert.equal(result.issue,valid ? undefined : 'malformed');
      if (valid) assert.ok(validateSpec(result.draft).ok);
    } finally {budget.dispose();}
  }
});

test('a fenced valid blind report passes after a real win, but extra report properties do not', async () => {
  for (const [report,passed] of [[REPORT,true],[{...REPORT,rawRule:SENTINEL},false]] as const) {
    const context = {
      budget:new ModelBudget({maxCalls:6,timeoutMs:500}),pool:new ModelPool(),
      transport:fake((req) => req.tools ? blindSuccess(req) : {
        message:{role:'assistant',content:'```json\n' + JSON.stringify(report) + '\n```'},
      }),
    };
    try {
      const result = await playtest(context,hybridFixture);
      assert.equal(result.solved,true);
      assert.equal(result.passed,passed);
    } finally {context.budget.dispose();}
  }
});

test('designer receives concise hybrid checks but no private fixture or solution',async () => {
  const transport = fake(({messages,maxTokens,tools:enabledTools}) => {
    assert.equal(maxTokens,3_800);
    assert.equal(enabledTools,undefined);
    const instruction = messages[0].content ?? '';
    assert.match(instruction,/one compact JSON object/);
    assert.match(instruction,/actually changes that lever part's signal/);
    assert.match(instruction,/different immediate changes to at least one nonlever signal/);
    assert.match(instruction,/terminal winning node has solved:true and no moves/);
    assert.match(instruction,/omit explicit positions unless you can place every part/);
    const wire = JSON.stringify(messages);
    assert.equal(wire.includes(SENTINEL),false);
    assert.equal(wire.includes(hybridFixture.title),false);
    assert.equal(wire.includes('"id":"release"'),false);
    return assistant(hiddenFixture());
  });
  const budget = new ModelBudget({maxCalls:1,timeoutMs:2_000});
  try {
    const result = await design({budget,pool:new ModelPool(),transport},{mechanic:'hybrid',difficulty:'medium'});
    assert.ok(validateSpec(result.draft).ok);
  } finally {budget.dispose();}
});

test('pre-blind gate rejects a hard label on a two-move puzzle and a wrong generation brief',() => {
  const quick = structuredClone(hybridFixture);
  quick.difficulty = 'hard';
  quick.nodes.find(({id}) => id === 'rerouted')!.moves!.feed = 'release';
  const structural = validateSpec(quick);
  assert.ok(structural.ok);
  assert.equal(structural.shortestPath,2);
  const hard = checkCandidateDraft(quick,{mechanic:'hybrid',difficulty:'hard'});
  assert.equal(hard.ok,false);
  if (!hard.ok) {
    assert.equal(hard.code,'difficulty-band');
    assert.match(hard.findings.join(' '),/2 moves.*4–8/);
    assert.equal(hard.findings.join(' ').includes(quick.title),false);
  }

  const wrong = checkCandidateDraft(hybridFixture,{mechanic:'routing',difficulty:'medium'});
  assert.equal(wrong.ok,false);
  if (!wrong.ok) assert.equal(wrong.code,'brief-mismatch');

  const eligible = checkCandidateDraft(hybridFixture,{mechanic:'hybrid',difficulty:'medium'});
  assert.ok(eligible.ok);
  assert.equal(eligible.checked.hybridWitness,true);
  const duplicate = checkCandidateDraft(hybridFixture,{mechanic:'hybrid',difficulty:'medium'},
    new Set([eligible.checked.signature]));
  assert.equal(duplicate.ok,false);
  if (!duplicate.ok) assert.equal(duplicate.code,'duplicate');
});

test('production uses the deterministic gate before any blind calls',async () => {
  const budget = new ModelBudget({maxCalls:4,timeoutMs:500});
  let blind = 0;
  try {
    const result = await runCandidate({
      budget,pool:new ModelPool(),transport:fake((request) => {
        if (!isDesigner(request)) blind++;
        return assistant(hybridFixture);
      }),
    },{mechanic:'routing',difficulty:'medium'});
    assert.equal(blind,0);
    assert.equal(result.revised,true);
    assert.equal(result.status,'rejected');
    assert.deepEqual(result.diagnostics.map(({code}) => code),['brief-mismatch','brief-mismatch']);
  } finally {budget.dispose();}
});

test('blind acceptance requires observed feedback without changing the engine-solved outcome',async () => {
  for (const [evidence,passed] of [
    [['The gate requested the private authorization code.'],false],
    [['The gate requested the private authorization code.', ' The transfer gate released. '],true],
  ] as const) {
    const budget = new ModelBudget({maxCalls:4,timeoutMs:500});
    try {
      const tested = await playtest({
        budget,pool:new ModelPool(),transport:fake((request) => request.tools ? blindSuccess(request) :
          assistant({...REPORT,evidence})),
      },hybridFixture);
      assert.equal(tested.solved,true);
      assert.equal(tested.passed,passed);
      assert.equal(tested.reason,passed ? 'passed' : 'unsupported-evidence');
      assert.deepEqual(tested.report?.evidence,passed ? ['The transfer gate released.'] : undefined);
    } finally {budget.dispose();}
  }
});

test('queue reports safe rejection, rate-limit, provider, and deadline classes',async () => {
  for (const [stage,adapter] of [
    ['No puzzle passed',fake(() => assistant({hidden:SENTINEL}))],
    ['Generation limit reached',fake(() => {throw new ModelFailure('rate-limit');})],
    ['AI service unavailable',fake(() => {throw Error(SENTINEL);})],
    ['Generation timed out',fake(() => new Promise(() => {}))],
  ] as const) {
    const workshop = new Workshop({transport:adapter,jobTimeoutMs:30});
    const {id,snapshot} = workshop.session();
    try {
      workshop.dispatch(id,snapshot.game.scene.id,{type:'prepare'});
      for (let n=0; n<15 && workshop.view(id).queue.status === 'generating'; n++) await setTimeout(5);
      const status = workshop.view(id);
      assert.equal(status.game.scene.id,snapshot.game.scene.id);
      assert.equal(status.queue.status,'unavailable');
      assert.equal(status.queue.stage,stage);
      assert.equal(JSON.stringify(status).includes(SENTINEL),false);
    } finally {workshop.shutdown();}
  }
});

test('process allowance exhaustion calls for a restart; a retry cannot admit a model call',async () => {
  let dispatched = 0;
  const workshop = new Workshop({
    pool:new ModelPool({maxTotalCalls:0}),
    transport:fake(() => {dispatched++;return assistant(hybridFixture);}),
  });
  const {id,snapshot} = workshop.session();
  try {
    const puzzleId = snapshot.game.scene.id;
    for (const type of ['prepare','retry'] as const) {
      workshop.dispatch(id,puzzleId,{type});
      await until(() => workshop.view(id).queue.status === 'unavailable');
      const {stage,message} = workshop.view(id).queue;
      assert.equal(stage,'Local generation allowance exhausted');
      assert.match(message,/Restart the local Underlock server/);
      assert.doesNotMatch(message,/wait/i);
    }
    assert.equal(dispatched,0);
  } finally {workshop.shutdown();}
});

test('unexpected pipeline failures emit only a fixed internal operator signal',async () => {
  const signals:string[] = [];
  class BrokenPool extends ModelPool {
    override complete():Promise<ModelResponse> {throw Error(SENTINEL);}
  }
  const workshop = new Workshop({
    pool:new BrokenPool(),
    transport:fake(() => assistant(hybridFixture)),
    onDiagnostic:(code) => signals.push(code),
  });
  const {id,snapshot} = workshop.session();
  try {
    workshop.dispatch(id,snapshot.game.scene.id,{type:'prepare'});
    await until(() => workshop.view(id).queue.status === 'unavailable');
    const status = workshop.view(id);
    assert.equal(status.queue.stage,'Workshop error');
    assert.deepEqual(signals,['internal']);
    assert.equal(JSON.stringify([signals,status]).includes(SENTINEL),false);
    assert.equal(status.game.scene.id,snapshot.game.scene.id);
  } finally {workshop.shutdown();}
});
