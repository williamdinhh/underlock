import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Workshop} from '../server/workshop.ts';
import {hybridFixture} from '../server/seeds.ts';
import {puzzleBank} from '../server/puzzle-bank.ts';
import type {ModelRequest, ModelResponse, ModelTransport} from '../server/model.ts';
import {ModelBudget,ModelFailure,ModelPool} from '../server/model.ts';
import {coachCode} from '../server/coach.ts';
import {beforeEach} from 'node:test';
import {processRecent} from '../server/variety.ts';
import {assemblySeams} from '../server/assembly.ts';
import {codeSeams} from '../server/deduction.ts';
import {driftSeams} from '../server/drift.ts';
import {escapeSeams} from '../server/escape.ts';

// The server draws secret codes, tile orders and drift seeds itself. These tests need known secrets.
beforeEach(() => {
  processRecent.clear();
  codeSeams.pickAnswer = () => '01234';
  assemblySeams.pickOrder = () => [5,1,3,0,4,2];
  driftSeams.pickSeed = () => '42';
  escapeSeams.pickPattern = () => 'alternate';
});


function transport(handle:(request:ModelRequest)=>ModelResponse):ModelTransport {
  return {model:'challenge-fixture',async complete(request) {return handle(request);}};
}

function text(value:unknown):ModelResponse {
  return {message:{role:'assistant',content:JSON.stringify(value)}};
}

function call(name:string,args:object,id='guide') {
  return {id,type:'function' as const,function:{name,arguments:JSON.stringify(args)}};
}

test('generation distinguishes a stopped gateway or local allowance from a rejected draft',async ()=>{
  const refusing = transport(()=>{throw new ModelFailure('rate-limit');});
  for (const [pool,status] of [[new ModelPool({maxTotalCalls:0}),503],[new ModelPool(),429]] as const) {
    const workshop = new Workshop({transport:refusing,pool});
    const {id} = workshop.session();
    try {
      await assert.rejects(workshop.createCode(id,new AbortController().signal,false),{status});
    } finally {workshop.shutdown();}
  }
});

test('clue coach uses public counts and falls back when model text looks like an answer',async ()=>{
  const provider = transport(request=>{
    const wire = JSON.stringify(request);
    assert.equal(wire.includes('01234'),false);
    assert.equal(wire.includes('98765'),false);
    return {message:{role:'assistant',content:'Try 12345.'}};
  });
  const budget = new ModelBudget({maxCalls:1,timeoutMs:1_000});
  try {
    const hint = await coachCode({pool:new ModelPool(),transport:provider,budget},{
      title:'Vault',difficulty:'expert',clues:[{digits:'01234',inPlace:0,present:3}],
    },'98765');
    assert.equal(hint.actualPresent,0);
    assert.equal(hint.clue.present,3);
    assert.match(hint.tip,/Compare how many digits/);
  } finally {budget.dispose();}
});

test('expert code board has one solution and holds its answer and replay on the server',async () => {
  const answer = '01234';
  const provider = transport(request => {
    if (!request.tools) return text({title:'Test deduction board',answer});
    const observation = request.messages.findLast(message => message.role === 'tool');
    if (!observation) {
      assert.equal(JSON.stringify(request).includes(answer),false);
      const publicBoard = JSON.parse(request.messages[1].content ?? '{}');
      return {message:{role:'assistant',content:null,tool_calls:[call('apply_clues',{
        indices:publicBoard.clues.map((_:unknown,index:number)=>index),
      })]}};
    }
    const filtered = JSON.parse(observation.content);
    assert.deepEqual(filtered.candidates,[answer]);
    return {message:{role:'assistant',content:null,tool_calls:[call('submit_guess',{answer:filtered.candidates[0]})]}};
  });
  const workshop = new Workshop({transport:provider});
  const {id} = workshop.session();
  const stranger = workshop.session();
  try {
    const result = await workshop.createCode(id,new AbortController().signal,false);
    assert.equal(result.status,'verified');
    assert.deepEqual(result.steps,[]);
    assert.equal(JSON.stringify(result).includes(answer),false);
    assert.ok(result.board);
    const boardId = result.board.id;
    assert.throws(() => workshop.revealCode(stranger.id,boardId),{status:404});
    assert.throws(() => workshop.revealCode(id,boardId),{status:409});
    assert.throws(() => workshop.guessCode(stranger.id,boardId,answer),{status:404});

    const candidates = Array.from({length:100_000},(_,index)=>String(index).padStart(5,'0'))
      .filter(code=>new Set(code).size === 5);
    const satisfies = (code:string,clues:typeof result.board.clues) => clues.every(row =>
      [...row.digits].filter((digit,index)=>code[index] === digit).length === row.inPlace &&
      [...row.digits].filter(digit=>code.includes(digit)).length === row.present);
    assert.deepEqual(candidates.filter(code => satisfies(code,result.board!.clues)),[answer]);
    for (let index=0;index<result.board.clues.length;index++) {
      const rest = result.board.clues.filter((_,row)=>row !== index);
      assert.ok(candidates.some(code=>code !== answer && satisfies(code,rest)));
    }
    for (let index=0;index<8;index++) {
      assert.deepEqual(workshop.guessCode(id,boardId,'98765'),{matched:false,remaining:7-index});
    }
    assert.throws(()=>workshop.guessCode(id,boardId,answer),{status:429});
    const hint = workshop.hintCode(id,boardId);
    assert.equal(hint.used,1);
    assert.equal(hint.step.before,30_240);
    assert.ok(hint.step.remaining < hint.step.before);
    const replay = workshop.revealCode(id,boardId);
    assert.equal(replay.steps.at(-1)?.observation,answer);
    assert.equal(replay.deductions.at(-1)?.remaining,1);
  } finally {workshop.shutdown();}
});

test('uploaded machines are blind-playtested in an isolated copy and become playable explicitly',async () => {
  const provider = transport(request => {
    if (request.tools) {
      assert.equal(JSON.stringify(request).includes('"nodes"'),false);
      return {message:{role:'assistant',content:null,tool_calls:[
        call('act',{actionId:'throw'},'one'),call('act',{actionId:'feed'},'two'),call('act',{actionId:'release'},'three'),
      ]}};
    }
    const last = request.messages.findLast(message => message.role === 'tool')!;
    return text({inference:'The transfer opens the release.',evidence:[JSON.parse(last.content).observation.message],ambiguities:[]});
  });
  const workshop = new Workshop({transport:provider});
  const {id,snapshot} = workshop.session();
  try {
    const result = await workshop.challenge(id,{mode:'machine',spec:hybridFixture},new AbortController().signal);
    assert.equal(result.status,'verified');
    assert.ok(result.readyToken);
    assert.equal(result.steps.at(-1)?.game?.observation.solved,true);
    assert.equal(workshop.view(id).game.scene.id,snapshot.game.scene.id);
    const played = workshop.dispatch(id,snapshot.game.scene.id,{type:'open',readyToken:result.readyToken});
    assert.equal(played.game.scene.title,hybridFixture.title);
    assert.equal(played.game.observation.solved,false);
    assert.throws(()=>workshop.dispatch(id,played.game.scene.id,{type:'open',readyToken:result.readyToken!}),{status:409});
  } finally {workshop.shutdown();}
});

test('linked locks reveal the second board only after solving the first',async () => {
  const firstAnswer = '01234';
  const provider = transport(request => {
    if (!request.tools) return text({title:'Linked archive',answer:firstAnswer});
    const tool = request.messages.findLast(message=>message.role === 'tool');
    const payload = JSON.parse(request.messages[1].content ?? '{}');
    if (!tool) {
      return {message:{role:'assistant',content:null,tool_calls:[call('apply_clues',{
        indices:payload.clues.map((_:unknown,index:number)=>index),
      })]}};
    }
    const {candidates} = JSON.parse(tool.content);
    assert.equal(candidates.length,1);
    return {message:{role:'assistant',content:null,tool_calls:[call('submit_guess',{answer:candidates[0]})]}};
  });
  const workshop = new Workshop({transport:provider});
  const {id} = workshop.session();
  try {
    const result = await workshop.createCode(id,new AbortController().signal,false,'expert','linked');
    assert.equal(result.status,'verified');
    assert.equal(result.board?.stage,1);
    assert.ok(result.board);
    assert.equal(workshop.guessCode(id,result.board.id,'56789').next,undefined);
    const unlocked = workshop.guessCode(id,result.board.id,firstAnswer);
    assert.ok(unlocked.next);
    assert.equal(unlocked.next.stage,2);
    assert.equal(unlocked.next.sharedDigits,firstAnswer);
    assert.equal(workshop.guessCode(id,result.board.id,firstAnswer).next?.id,unlocked.next.id);
    assert.throws(()=>workshop.revealCode(id,unlocked.next!.id),{status:409});
    assert.equal(workshop.hintCode(id,unlocked.next.id).step.before,120);
    const replay = workshop.revealCode(id,unlocked.next.id);
    assert.equal(replay.deductions.at(-1)?.remaining,1);
    const guess = replay.steps.at(-1)?.observation;
    assert.ok(guess && guess !== firstAnswer);
    assert.equal(workshop.guessCode(id,unlocked.next.id,guess).matched,true);
  } finally {workshop.shutdown();}
});

for (const [title,columns] of [['Tiled observatory',2],['North gallery',3]] as const) {
test(`${columns}-column spatial boards accept unique placements and gate the replay`,async () => {
  const expected = ['tile6','tile2','tile4','tile1','tile5','tile3'];
  const provider = transport(request=>{
    if (!request.tools) return text({
      title,labels:['Sun','Cloud','Moon','Peak','Lake','Star'],order:[6,2,4,1,5,3],
    });
    const tool = request.messages.findLast(message=>message.role === 'tool');
    if (!tool) {
      const view = JSON.parse(request.messages[1].content ?? '{}');
      assert.equal(Object.hasOwn(view,'order'),false);
      return {message:{role:'assistant',content:null,tool_calls:[call('apply_clues',{
        clues:view.clues.map((_:unknown,index:number)=>index+1),
      })]}};
    }
    const answer = JSON.parse(tool.content);
    const arrangements = answer.orders ?? answer.arrangements ?? answer.candidates;
    assert.deepEqual(arrangements,[expected]);
    return {message:{role:'assistant',content:null,tool_calls:[call('submit_order',{order:arrangements[0]})]}};
  });
  const workshop = new Workshop({transport:provider});
  const {id} = workshop.session();
  try {
    const result = await workshop.createCode(id,new AbortController().signal,false,'expert','assembly');
    assert.equal(result.status,'verified');
    assert.ok(result.assembly?.id);
    assert.equal(result.assembly.columns,columns);
    assert.ok(result.assembly.clues.some(clue=>clue.startsWith('Exactly one of')));
    const boardId = result.assembly.id;
    assert.deepEqual(result.steps,[]);
    assert.throws(()=>workshop.revealAssembly(id,boardId),{status:409});
    assert.throws(()=>workshop.guessAssembly(id,boardId,Array(6).fill('tile1')),{status:400});
    assert.throws(()=>workshop.hintAssembly(id,boardId,Array(6).fill('tile1')),{status:400});
    const hint = workshop.hintAssembly(id,boardId,['tile1',null,null,null,null,null]);
    assert.equal(hint.used,1);
    assert.match(hint.text,/Sun/);
    assert.doesNotMatch(hint.text,/position \d/);
    assert.equal(workshop.revealAssembly(id,boardId).steps.at(-1)?.placement?.length,6);
    assert.deepEqual(workshop.guessAssembly(id,boardId,expected),{matched:true,remaining:7});
  } finally {workshop.shutdown();}
});
}

let routeTitles = 0;
function routeProvider(stable = false) {
  return transport(request=>{
    const prompt = request.messages[0].content ?? '';
    if (prompt.startsWith('Invent a spatial')) return text({
      title:stable ? 'Assembly checkpoint' : `Assembly checkpoint ${++routeTitles}`,labels:['Sun','Cloud','Moon','Peak','Lake','Star'],order:[6,2,4,1,5,3],
    });
    if (prompt.startsWith('Design a mechanical escape exit')) return text({title:`Exit checkpoint ${++routeTitles}`});
    if (prompt.startsWith('Invent an original title')) return text({title:`Route code ${++routeTitles}`});
    const observed = request.messages.findLast(message=>message.role==='tool');
    if (request.tools?.some(tool=>tool.function.name==='submit_guess')) {
      if (observed) return {message:{role:'assistant',content:null,tool_calls:[call('submit_guess',{
        answer:JSON.parse(observed.content).candidates[0],
      })]}};
      const view = JSON.parse(request.messages[1].content ?? '{}');
      return {message:{role:'assistant',content:null,tool_calls:[call('apply_clues',{
        indices:view.clues.map((_:unknown,index:number)=>index),
      })]}};
    }
    if (request.tools?.some(tool=>tool.function.name==='submit_order')) {
      if (observed) return {message:{role:'assistant',content:null,tool_calls:[call('submit_order',{
        order:JSON.parse(observed.content).arrangements[0],
      })]}};
      const view = JSON.parse(request.messages[1].content ?? '{}');
      return {message:{role:'assistant',content:null,tool_calls:[call('apply_clues',{
        clues:view.clues.map((_:unknown,index:number)=>index+1),
      })]}};
    }
    if (!observed) return {message:{role:'assistant',content:null,tool_calls:
      ['turn','send','turn','send','turn','send'].map((actionId,index)=>call('act',{actionId},String(index))),
    }};
    return text({inference:'Both trips activate the exit.',evidence:[JSON.parse(observed.content).observation.message],ambiguities:[]});
  });
}

test('escape routes withhold the verified 3D station until the assembly is solved',async () => {
  const order = ['tile6','tile2','tile4','tile1','tile5','tile3'];
  const workshop = new Workshop({transport:routeProvider()});
  const {id,snapshot} = workshop.session();
  try {
    const created = await workshop.createCode(id,new AbortController().signal,false,'expert','escape');
    assert.equal(created.status,'verified');
    assert.equal(created.assembly?.experience,'escape');
    assert.ok(created.assembly?.id);
    assert.equal(created.readyToken,undefined);
    assert.equal(workshop.guessAssembly(id,created.assembly.id,[...order].reverse()).readyToken,undefined);
    const next = workshop.guessAssembly(id,created.assembly.id,order);
    assert.ok(next.readyToken);
    const final = workshop.dispatch(id,snapshot.game.scene.id,{type:'open',readyToken:next.readyToken});
    assert.equal(final.experience,'escape');
    assert.equal(final.game.scene.title,'Exit checkpoint 2');
    assert.equal(final.game.observation.solved,false);
  } finally {workshop.shutdown();}
});

test('Impossible routes publish one station at a time and only unlock the machine after two solves',async ()=>{
  const workshop = new Workshop({transport:routeProvider()});
  const {id,snapshot} = workshop.session();
  const order = ['tile6','tile2','tile4','tile1','tile5','tile3'];
  try {
    let current = await workshop.createCode(id,new AbortController().signal,true,'impossible');
    for (let stage=1;stage<=2;stage++) {
      assert.equal(current.status,'verified');
      assert.deepEqual(current.trial,{stage,total:3});
      assert.equal(current.readyToken,undefined);
      if (current.board) {
        const boardId = current.board.id;
        assert.equal(workshop.guessCode(id,boardId,'56789').nextStation,undefined);
        workshop.hintCode(id,boardId);
        const answer = workshop.revealCode(id,boardId).steps.at(-1)?.observation;
        assert.ok(answer);
        const next = workshop.guessCode(id,boardId,answer).nextStation;
        assert.ok(next);
        assert.deepEqual(workshop.guessCode(id,boardId,answer).nextStation,next);
        current = next;
      } else {
        assert.ok(current.assembly?.id);
        const boardId = current.assembly.id;
        assert.equal(workshop.guessAssembly(id,boardId,[...order].reverse()).nextStation,undefined);
        const next = workshop.guessAssembly(id,boardId,order).nextStation;
        assert.ok(next);
        current = next;
      }
    }
    assert.deepEqual(current.trial,{stage:3,total:3});
    assert.ok(current.readyToken);
    const final = workshop.dispatch(id,snapshot.game.scene.id,{type:'open',readyToken:current.readyToken});
    assert.equal(final.experience,'trial');
    assert.equal(final.game.observation.solved,false);
  } finally {workshop.shutdown();}
});

test('manual Next changes the gameplay family and rejects a repeated board without replacing it',async ()=>{
  let now = 0;
  let requests = 0;
  const wrapped = routeProvider(true);
  const provider:ModelTransport = {model:wrapped.model,complete(request,signal) {
    requests++;
    return wrapped.complete(request,signal);
  }};
  const workshop = new Workshop({transport:provider,puzzleBank,automaticGeneration:false,now:()=>now});
  const {id,snapshot} = workshop.session();
  const signal = new AbortController().signal;
  try {
    let state = snapshot;
    for (let index=0;index<3;index++) {
      assert.ok(state.queue.readyToken);
      state = workshop.dispatch(id,state.game.scene.id,{type:'open',readyToken:state.queue.readyToken});
    }
    for (let step=0;step<5;step++) {
      state = workshop.dispatch(id,state.game.scene.id,{type:'action',actionId:state.game.scene.actions[0].id});
    }
    assert.equal(requests,0);
    const opened = await workshop.createCode(id,signal,false,'adaptive','assembly');
    assert.equal(opened.status,'verified');
    assert.ok(opened.assembly?.id);
    assert.equal(opened.assembly.difficulty,'hard');
    assert.equal(workshop.view(id).game.scene.id,state.game.scene.id);
    now += 6_000;
    processRecent.clear();
    const duplicate = await workshop.createCode(id,signal,false,'hard','assembly');
    assert.equal(duplicate.status,'unsolved');
    assert.equal(workshop.hintAssembly(id,opened.assembly.id).used,1);
    now += 6_000;
    const previousCalls = requests;
    const next = await workshop.createCode(id,signal,true,'hard','code',true);
    assert.equal(next.status,'unsolved');
    assert.equal(next.assembly,undefined);
    assert.ok(requests > previousCalls);
    assert.equal(workshop.view(id).game.scene.id,state.game.scene.id);
  } finally {workshop.shutdown();}
});

test('two quick, clean solves raise the recommendation and taking longer alone does not lower it',()=>{
  function recommendation(delay:number) {
    let now = 0;
    const workshop = new Workshop({now:()=>now});
    const {id,snapshot} = workshop.session();
    function play(puzzleId:string,moves:string[]) {
      for (const [index,actionId] of moves.entries()) {
        if (index === 1) now += delay;
        workshop.dispatch(id,puzzleId,{type:'action',actionId});
      }
    }
    try {
      play(snapshot.game.scene.id,['seat-amber','seat-cobalt','press','seat-cobalt','press']);
      const token = workshop.view(id).queue.readyToken!;
      const second = workshop.dispatch(id,snapshot.game.scene.id,{type:'open',readyToken:token});
      play(second.game.scene.id,['route-west','send','route-east','send']);
      return workshop.view(id).recommendedStudioDifficulty;
    } finally {workshop.shutdown();}
  }
  assert.equal(recommendation(12_000),'expert');
  assert.equal(recommendation(240_000),'hard');
});
