import assert from 'node:assert/strict';
import {test} from 'node:test';
import {driftLevels,driftPractice,moveDrift,routeDrift,startDrift,verifyDrift} from '../shared/drift.ts';
import {createDrift} from '../server/drift.ts';
import {ModelBudget,ModelPool} from '../server/model.ts';
import type {ModelTransport} from '../server/model.ts';
import {Workshop} from '../server/workshop.ts';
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


test('each practice route is solvable and wins only with both beacons',()=>{
  const distances = driftLevels.map(board=>{
    const checked = verifyDrift(board);
    assert.ok(checked.ok);
    let state = startDrift(board);
    const route = routeDrift(board,state);
    assert.ok(route);
    for (const direction of route) state = moveDrift(board,state,direction).state;
    assert.equal(state.collected,3);
    assert.equal(state.solved,true);
    return checked.shortestMoves;
  });
  assert.deepEqual(distances,[8,11,12]);
  assert.equal(verifyDrift({title:'Blocked',rows:['#####','#SaE#','###b#','#####']}).ok,false);
});

test('Switchback and Echo routes exercise their distinct rules before reaching the exit',()=>{
  for (const board of driftPractice) {
    assert.ok(verifyDrift(board).ok);
    let state = startDrift(board);
    const route = routeDrift(board,state);
    assert.ok(route);
    let twist = false;
    for (const direction of route) {
      const next = moveDrift(board,state,direction).state;
      if (board.variant === 'switchback') twist ||= state.phase !== next.phase;
      if (board.variant === 'echo' && (state.collected === 1 || state.collected === 2)) {
        twist ||= (direction === 'right' && next.x < state.x) || (direction === 'left' && next.x > state.x);
      }
      state = next;
    }
    assert.equal(twist,true,board.title);
    assert.equal(state.solved,true,board.title);
  }
});

let driftTitles = 0;
const movementTransport:ModelTransport = {model:'drift-fixture',async complete(request) {
    if (!request.tools) return {message:{role:'assistant',content:JSON.stringify({title:`Northern Express ${++driftTitles}`,seed:42})}};
    const clue = request.messages.findLast(message=>message.role==='tool');
    const board = JSON.parse(request.messages[1].content ?? '');
    assert.deepEqual(Object.keys(board).sort(),['rows','title','variant']);
    return {message:{role:'assistant',content:null,tool_calls:[{
      id:clue ? 'movement' : 'plan',type:'function',function:{
        name:clue ? 'move' : 'plan_route',
        arguments:clue ? JSON.stringify({directions:JSON.parse(clue.content).directions}) : '{}',
      },
    }]}};
}};

test('live-style Drift generation designs, verifies, and executes solutions on public board data',async ()=>{
  const transport = movementTransport;
  const pool = new ModelPool();
  const budget = new ModelBudget({maxCalls:15,timeoutMs:5_000});
  try {
    const first = await createDrift({transport,pool,budget},'hard',new Set(),'glide');
    assert.ok(first.board && first.signature);
    assert.equal(verifyDrift(first.board).ok,true);
    const second = await createDrift({transport,pool,budget},'hard',new Set([first.signature]),'glide');
    assert.ok(second.board && second.signature);
    assert.notEqual(second.signature,first.signature);
    for (const variant of ['switchback','echo'] as const) {
      const generated = await createDrift({transport,pool,budget},'hard',new Set(),variant);
      assert.equal(generated.board?.variant,variant);
      assert.ok(verifyDrift(generated.board).ok);
    }
  } finally {budget.dispose();}
});

test('New puzzle and Surprise me exclude all movement variants after a movement puzzle',async ()=>{
  let now = 0;
  let movementDrafts = 0;
  let otherDrafts = 0;
  const transport:ModelTransport = {model:movementTransport.model,async complete(request,signal) {
    const prompt = request.messages[0].content ?? '';
    if (prompt.startsWith('Invent a fresh movement puzzle seed')) movementDrafts++;
    else if (!prompt.startsWith('Solve this public movement board')) {
      otherDrafts++;
      return {message:{role:'assistant',content:'{}'}};
    }
    return movementTransport.complete(request,signal);
  }};
  const workshop = new Workshop({transport,now:()=>now,automaticGeneration:false});
  const {id} = workshop.session();
  const signal = new AbortController().signal;
  try {
    const first = await workshop.createCode(id,signal,false,'hard','drift');
    assert.equal(first.status,'verified');
    assert.ok(first.drift);
    for (const nextGenerated of [true,false]) {
      now += 6_000;
      const previousOtherDrafts = otherDrafts;
      const next = await workshop.createCode(id,signal,true,'hard','code',nextGenerated);
      assert.equal(next.drift,undefined);
      assert.equal(movementDrafts,1);
      assert.ok(otherDrafts > previousOtherDrafts);
    }
  } finally {workshop.shutdown();}
});
