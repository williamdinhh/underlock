import assert from 'node:assert/strict';
// Offline practice riddles are random; these tests assume a stable first riddle.
process.env.UNDERLOCK_FIXED_PRACTICE = '1';
import {test} from 'node:test';
import {Workshop} from '../server/workshop.ts';
import type {ModelRequest,ModelResponse,ModelTransport} from '../server/model.ts';

type Stub = ModelTransport & {requests:ModelRequest[]};
function stub(reply:string|Error = 'Think of it as a seating chart.',gate?:Promise<void>):Stub {
  const requests:ModelRequest[] = [];
  return {model:'stub',requests,async complete(request) {
    requests.push(request);
    if (gate) await gate;
    if (reply instanceof Error) throw reply;
    return {message:{role:'assistant',content:reply}} satisfies ModelResponse;
  }};
}
function setup(options:{transport?:ModelTransport;tutor?:ModelTransport} = {}) {
  let now = 1_000_000;
  const workshop = new Workshop({
    ...(options.transport ? {transport:options.transport} : {}),
    ...(options.tutor ? {routing:{tutorTransport:options.tutor}} : {}),
    automaticGeneration:false,now:() => now,
  });
  const {id} = workshop.session();
  return {workshop,id,tick:(ms = 2_100) => {now += ms;}};
}
let counter = 0;
// Each call asks something new: identical repeats are answered from the server-side cache by design.
const question = (boardId:string,extra:Record<string,unknown> = {}) => ({kind:'logic' as const,boardId,step:0,message:`Why is this step true? (ask ${++counter})`,history:[],...extra});

test('the tutor stays closed until the walkthrough is opened, then answers', async () => {
  const model = stub();
  const {workshop,id} = setup({transport:model});
  const board = workshop.practiceLogic(id).logic!;
  await assert.rejects(workshop.askTutor(id,question(board.id!)),{status:409,message:'Open the walkthrough first.'});
  assert.equal(model.requests.length,0);
  workshop.hintLogic(id,board.id!);
  workshop.revealLogic(id,board.id!);
  const answer = await workshop.askTutor(id,question(board.id!));
  assert.deepEqual(answer,{reply:'Think of it as a seating chart.',questionsLeft:11});
  await assert.rejects(workshop.askTutor(id,{...question(board.id!),boardId:'other'}),{status:404});
});

test('truth and lies boards need their own walkthrough too', async () => {
  const model = stub();
  const {workshop,id} = setup({transport:model});
  const board = workshop.practiceLiars(id).liars!;
  await assert.rejects(workshop.askTutor(id,{...question(board.id!),kind:'liars'}),{status:409});
  workshop.hintLiars(id,board.id!);
  workshop.revealLiars(id,board.id!);
  assert.equal((await workshop.askTutor(id,{...question(board.id!),kind:'liars'})).questionsLeft,11);
  const text = JSON.stringify(model.requests[0]!.messages);
  assert.ok(text.includes(board.statements[0]!.speaker));
});

test('the model request holds the walkthrough and public clues but no private fields', async () => {
  const model = stub();
  const {workshop,id} = setup({transport:model});
  const board = workshop.practiceLogic(id).logic!;
  workshop.hintLogic(id,board.id!);
  const reveal = workshop.revealLogic(id,board.id!);
  await workshop.askTutor(id,question(board.id!,{step:99}));
  const sent = model.requests[0]!;
  const text = sent.messages.map(message => String(message.content)).join('\n');
  assert.ok(text.includes(reveal.walkthrough.steps[0]!.title));
  assert.ok(text.includes(board.clues[0]!));
  assert.ok(text.includes(`Step ${reveal.walkthrough.steps.length} [CURRENT STEP`));
  for (const bad of ['"rule"','"solution"']) assert.ok(!text.includes(bad),bad);
  assert.ok(!sent.tools?.length);
});

test('bad questions are rejected with 400 and do not use a question', async () => {
  const model = stub();
  const {workshop,id,tick} = setup({transport:model});
  const board = workshop.practiceLogic(id).logic!;
  workshop.hintLogic(id,board.id!);
  workshop.revealLogic(id,board.id!);
  for (const message of ['',' \n ',7,null,'x'.repeat(401)]) {
    await assert.rejects(workshop.askTutor(id,question(board.id!,{message})),{status:400,message:'Write a question of up to 400 characters.'});
  }
  assert.equal(model.requests.length,0);
  tick();
  assert.equal((await workshop.askTutor(id,question(board.id!))).questionsLeft,11);
});

test('twelve questions per board, then 429', async () => {
  const {workshop,id,tick} = setup({transport:stub()});
  const board = workshop.practiceLogic(id).logic!;
  workshop.hintLogic(id,board.id!);
  workshop.revealLogic(id,board.id!);
  for (let i = 0;i < 12;i++) {
    const result = await workshop.askTutor(id,question(board.id!));
    assert.equal(result.questionsLeft,11 - i);
    tick(7_000); // stay under the ten-per-minute room limit
  }
  await assert.rejects(workshop.askTutor(id,question(board.id!)),{status:429,message:'You have used all questions for this puzzle.'});
  const other = workshop.practiceLogic(id).logic!;
  workshop.hintLogic(id,other.id!);
  workshop.revealLogic(id,other.id!);
  assert.equal((await workshop.askTutor(id,question(other.id!))).questionsLeft,11);
});

test('no model connection means 503, and failed answers do not count', async () => {
  const offline = setup();
  const board = offline.workshop.practiceLogic(offline.id).logic!;
  offline.workshop.hintLogic(offline.id,board.id!);
  offline.workshop.revealLogic(offline.id,board.id!);
  await assert.rejects(offline.workshop.askTutor(offline.id,question(board.id!)),{status:503,message:'The tutor needs a live model connection.'});

  const broken = setup({tutor:stub(new Error('gateway down'))});
  const b = broken.workshop.practiceLogic(broken.id).logic!;
  broken.workshop.hintLogic(broken.id,b.id!);
  broken.workshop.revealLogic(broken.id,b.id!);
  await assert.rejects(broken.workshop.askTutor(broken.id,question(b.id!)),{status:503,message:'The tutor could not answer. Try again.'});
});

test('the tutor transport is preferred over the main one', async () => {
  const main = stub('main'), tutor = stub('tutor');
  const {workshop,id} = setup({transport:main,tutor});
  const board = workshop.practiceLogic(id).logic!;
  workshop.hintLogic(id,board.id!);
  workshop.revealLogic(id,board.id!);
  assert.equal((await workshop.askTutor(id,question(board.id!))).reply,'tutor');
  assert.equal(main.requests.length,0);
});

test('one question every two seconds and one in flight per room', async () => {
  let release!:() => void;
  const gate = new Promise<void>(resolve => {release = resolve;});
  const {workshop,id,tick} = setup({transport:stub('ok',gate)});
  const board = workshop.practiceLogic(id).logic!;
  workshop.hintLogic(id,board.id!);
  workshop.revealLogic(id,board.id!);
  const first = workshop.askTutor(id,question(board.id!));
  await assert.rejects(workshop.askTutor(id,question(board.id!)),{status:409});
  release();
  assert.equal((await first).questionsLeft,11);
  await assert.rejects(workshop.askTutor(id,question(board.id!)),{status:429,message:'Wait a moment before asking again.'});
  tick();
  assert.equal((await workshop.askTutor(id,question(board.id!))).questionsLeft,10);
});

test('hints stop after the third and point to the walkthrough', () => {
  const {workshop,id} = setup();
  const logic = workshop.practiceLogic(id).logic!;
  for (let i = 1;i <= 3;i++) assert.equal(workshop.hintLogic(id,logic.id!).used,i);
  assert.throws(() => workshop.hintLogic(id,logic.id!),{status:429,message:'No more hints. Open the walkthrough.'});
  assert.throws(() => workshop.hintLogic(id,logic.id!),{status:429});
  const liars = workshop.practiceLiars(id).liars!;
  for (let i = 1;i <= 3;i++) assert.equal(workshop.hintLiars(id,liars.id!).used,i);
  assert.throws(() => workshop.hintLiars(id,liars.id!),{status:429,message:'No more hints. Open the walkthrough.'});
});
