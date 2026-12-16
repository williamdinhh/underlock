import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Workshop} from '../server/workshop.ts';
import {liarsBank} from '../server/liars-bank.ts';
import {checkLiarsDraft,contradictedSpeakers,createLiars,isLiarsSolved,liarsHint,liarsPublic,liarsShape,liarsSignature,solveLiars} from '../server/liars.ts';
import type {LiarsPuzzle} from '../server/liars.ts';
import {ModelBudget,ModelPool} from '../server/model.ts';
import type {ModelRequest,ModelResponse,ModelTransport} from '../server/model.ts';
import {beforeEach} from 'node:test';
import {processRecent} from '../server/variety.ts';
beforeEach(() => processRecent.clear());


const hard = liarsBank[0]!.puzzle;

function draftOf(puzzle:LiarsPuzzle,patch:(d:Record<string,any>)=>void = () => {}) {
  const d:Record<string,any> = {
    title:puzzle.title,story:puzzle.story,truthLabel:puzzle.truthLabel,lieLabel:puzzle.lieLabel,people:[...puzzle.people],
    solution:Object.fromEntries(puzzle.people.map((name,i) => [name,puzzle.solution[i] ? 'truth' : 'lie'])),
    statements:puzzle.statements.map(e => ({speaker:e.speaker,text:e.text,...e.rule})),
  };
  patch(d);
  return d;
}
const assignmentOf = (puzzle:LiarsPuzzle) => Object.fromEntries(puzzle.people.map((name,i) => [name,puzzle.solution[i] ? 'truth' : 'lie']));
const shapeOf = (puzzle:LiarsPuzzle) => liarsShape(liarsBank.find(item => item.puzzle === puzzle)!.difficulty);

test('every bank riddle has exactly one solution, enough variety, and passes the draft checker', () => {
  assert.ok(liarsBank.length >= 3);
  for (const {puzzle,difficulty} of liarsBank) {
    const found = solveLiars(puzzle.people,puzzle.statements,3);
    assert.deepEqual(found,[puzzle.solution],puzzle.title);
    assert.equal(puzzle.people.length,difficulty === 'hard' ? 4 : 5);
    assert.ok(new Set(puzzle.statements.map(e => e.rule.t)).size >= 3);
    assert.equal(checkLiarsDraft(draftOf(puzzle),shapeOf(puzzle)).ok,true,puzzle.title);
  }
});

test('draft checks reject wrong truth values, ambiguity, duplicate names and low variety', () => {
  const shape = shapeOf(hard);
  const wrong = checkLiarsDraft(draftOf(hard,d => {d.solution.Ben = 'truth';}),shape);
  assert.ok(!wrong.ok && /wrong truth value/.test(wrong.findings[0]!));
  // Restoring Ben's original wording ("exactly one of Ana and Dee is a Knave") also fits a second assignment.
  const ambiguous = checkLiarsDraft(draftOf(hard,d => {d.statements[1] = {speaker:'Ben',text:'Exactly one of Ana and Dee is a Knave.',t:'exactlyOne',a:'Ana',b:'Dee',kind:'lie'};}),shape);
  assert.ok(!ambiguous.ok && /more than one solution/.test(ambiguous.findings[0]!));
  const dupes = checkLiarsDraft(draftOf(hard,d => {d.people[1] = 'ana';}),shape);
  assert.ok(!dupes.ok && /unique/.test(dupes.findings[0]!));
  const variety = checkLiarsDraft(draftOf(hard),{n:4,minKinds:5});
  assert.ok(!variety.ok && /variety/.test(variety.findings[0]!));
  assert.equal(checkLiarsDraft(draftOf(hard),shape,new Set([liarsSignature(hard)])).ok,false);
  assert.equal(checkLiarsDraft('nope',shape).ok,false);
});

test('picks name contradicted speakers only once decided, and hints get more specific', () => {
  const none = hard.people.map(() => -1);
  assert.deepEqual(contradictedSpeakers(hard,none),[]);
  const solved = hard.solution.map(v => v ? 1 : 0);
  assert.ok(isLiarsSolved(hard,solved));
  assert.deepEqual(contradictedSpeakers(hard,solved),[]);
  const flipped = solved.map(v => 1 - v);
  assert.ok(!isLiarsSolved(hard,flipped));
  assert.ok(contradictedSpeakers(hard,flipped).length > 0);
  assert.match(liarsHint(hard,none,1),/Pick one person/);
  assert.match(liarsHint(hard,none,2),/ is an? (Knight|Knave)\./);
  assert.match(liarsHint(hard,none,3),/ is an? (Knight|Knave)\..* is an? /);
  assert.match(liarsHint(hard,flipped,1),/statement can't hold/);
  assert.match(liarsHint(hard,solved,1),/Every pick matches/);
});

test('the public board never carries rules or the solution', () => {
  const board = liarsPublic(hard,'hard');
  assert.deepEqual(Object.keys(board).sort(),['difficulty','lieLabel','people','statements','story','title','truthLabel']);
  assert.ok(!/"rule"|"solution"|"t":"/.test(JSON.stringify(board)));
  assert.deepEqual(Object.keys(board.statements[0]!).sort(),['speaker','text']);
});

function scripted(designs:unknown[],solverPicks:Record<string,string>[]):ModelTransport & {requests:ModelRequest[]} {
  const requests:ModelRequest[] = [];
  let design = 0, solve = 0;
  return {
    model:'stub',requests,
    async complete(request):Promise<ModelResponse> {
      requests.push(request);
      if (request.tools?.length) {
        const assignment = solverPicks[Math.min(solve++,solverPicks.length - 1)]!;
        return {message:{role:'assistant',content:'Working it out from the statements.',tool_calls:[{id:`c${solve}`,type:'function',function:{name:'submit_solution',arguments:JSON.stringify({assignment})}}]}};
      }
      return {message:{role:'assistant',content:JSON.stringify(designs[Math.min(design++,designs.length - 1)])}};
    },
  };
}

test('createLiars publishes only a riddle a blind solver cracks, and the solver never sees rules', async () => {
  const transport = scripted([draftOf(hard)],[assignmentOf(hard)]);
  const context = {transport,pool:new ModelPool(),budget:new ModelBudget({maxCalls:20,timeoutMs:10_000})};
  const result = await createLiars(context,'hard');
  assert.ok(result.puzzle && result.board);
  assert.equal(result.steps.at(-1)?.verdict,'match');
  const solverText = JSON.stringify(transport.requests.find(request => request.tools?.length)!.messages);
  assert.ok(!/"t":"|"rule"|"solution"/.test(solverText));
  assert.ok(solverText.includes(hard.statements[0]!.text));
  context.budget.dispose();
});

test('createLiars revises once after a blind failure and gives up if it fails again', async () => {
  const wrong = Object.fromEntries(hard.people.map((name,i) => [name,hard.solution[i] ? 'lie' : 'truth']));
  const transport = scripted([draftOf(hard)],[wrong]);
  const context = {transport,pool:new ModelPool(),budget:new ModelBudget({maxCalls:40,timeoutMs:10_000})};
  const result = await createLiars(context,'hard');
  assert.equal(result.puzzle,undefined);
  const designCalls = transport.requests.filter(request => !request.tools?.length);
  assert.equal(designCalls.length,2);
  assert.match(JSON.stringify(designCalls[1]!.messages),/blind solver reading only the statement text could not solve/);
  context.budget.dispose();
});

test('practice riddles play end to end through the workshop with gated walkthroughs', () => {
  const workshop = new Workshop();
  const {id} = workshop.session();
  const created = workshop.practiceLiars(id);
  assert.equal(created.source,'bank');
  const board = created.liars!;
  assert.ok(board.id && !('solution' in board));
  const empty = board.people.map(() => -1);
  assert.throws(() => workshop.revealLiars(id,board.id!),/hint before/);
  assert.throws(() => workshop.guessLiars(id,board.id!,[1,0]),/Pick truth/);
  assert.throws(() => workshop.guessLiars(id,board.id!,[1,0,2,0]),/Pick truth/);
  assert.equal(workshop.guessLiars(id,board.id!,empty).matched,false);
  assert.match(workshop.hintLiars(id,board.id!,empty).text,/Pick one person/);
  const reveal = workshop.revealLiars(id,board.id!);
  assert.equal(reveal.states.length,board.people.length);
  const check = workshop.guessLiars(id,board.id!,reveal.states);
  assert.equal(check.matched,true);
  assert.equal(check.attempts,2);
  assert.throws(() => workshop.guessLiars(id,'unknown-board',empty),/no longer active/);
  assert.notEqual(workshop.practiceLiars(id).liars!.title,board.title);
});

test('hints cap at three', () => {
  const workshop = new Workshop();
  const {id} = workshop.session();
  const board = workshop.practiceLiars(id).liars!;
  for (let i = 1;i <= 3;i++) assert.equal(workshop.hintLiars(id,board.id!).used,i);
  assert.throws(() => workshop.hintLiars(id,board.id!),{status:429,message:'No more hints. Open the walkthrough.'});
});

const NO_CHECKS = {status:429,message:'No checks left. Use a hint or open the walkthrough.'};
const wrongStates = (puzzle:LiarsPuzzle) => puzzle.solution.map(v => v ? 0 : 1);
/** Practice riddles are served in random order, so draw until the wanted one comes up. */
function practiceAt(workshop:Workshop,id:string,index:number) {
  const wanted = liarsBank[index]!;
  for (let i = 0;i < 200;i++) {
    const board = workshop.practiceLiars(id).liars!;
    if (index === liarsBank.length - 1 && wanted.difficulty !== 'hard' && wanted.difficulty !== 'expert') {
      if (board.difficulty === wanted.difficulty) return board;
    } else if (board.title === wanted.puzzle.title && board.difficulty === wanted.difficulty) return board;
  }
  throw new Error('wanted practice riddle never came up');
}

test('hard keeps per-speaker detail and unlimited checks', () => {
  const workshop = new Workshop();
  const {id} = workshop.session();
  const board = practiceAt(workshop,id,0);
  for (let i = 0;i < 20;i++) {
    const result = workshop.guessLiars(id,board.id!,wrongStates(hard));
    assert.ok(Array.isArray(result.contradicted) && result.contradicted.length > 0);
    assert.equal(result.checksLeft,undefined);
  }
});

test('expert reveals only how many statements are broken and allows exactly 12 checks', () => {
  const workshop = new Workshop();
  const {id} = workshop.session();
  const board = practiceAt(workshop,id,2);
  assert.equal(board.difficulty,'expert');
  const puzzle = liarsBank[2]!.puzzle;
  assert.throws(() => workshop.revealLiars(id,board.id!),{status:409});
  const seen:string[] = [];
  for (let i = 0;i < 12;i++) {
    const result = workshop.guessLiars(id,board.id!,wrongStates(puzzle));
    seen.push(JSON.stringify(result));
    assert.ok(typeof result.brokenCount === 'number' && result.brokenCount > 0);
    assert.equal(result.checksLeft,11 - i);
  }
  assert.ok(!seen.some(text => /contradicted|violated/.test(text)));
  assert.throws(() => workshop.guessLiars(id,board.id!,wrongStates(puzzle)),NO_CHECKS);
  const reveal = workshop.revealLiars(id,board.id!);
  assert.equal(reveal.walkthrough.kind,'liars');
  assert.ok(!/"rule"|"solution"/.test(JSON.stringify(reveal)));
});

test('master reveals only matched, allows exactly 5 checks, and hints never name a speaker', () => {
  const bank = liarsBank as unknown as {difficulty:string;puzzle:LiarsPuzzle}[];
  bank.push({difficulty:'master',puzzle:bank[2]!.puzzle});
  try {
    const workshop = new Workshop();
    const {id} = workshop.session();
    const board = practiceAt(workshop,id,bank.length - 1);
    assert.equal(board.difficulty,'master');
    const puzzle = bank[2]!.puzzle;
    const responses:unknown[] = [];
    const hint = workshop.hintLiars(id,board.id!,wrongStates(puzzle));
    responses.push(hint);
    assert.doesNotMatch(hint.text,/statement can't hold/);
    assert.match(hint.text,/Pick one person/);
    for (let i = 0;i < 5;i++) {
      const result = workshop.guessLiars(id,board.id!,wrongStates(puzzle));
      responses.push(result);
      assert.deepEqual(Object.keys(result).sort(),['attempts','checksLeft','matched']);
      assert.equal(result.checksLeft,4 - i);
    }
    assert.throws(() => workshop.guessLiars(id,board.id!,wrongStates(puzzle)),NO_CHECKS);
    responses.push(workshop.hintLiars(id,board.id!,wrongStates(puzzle)));
    assert.ok(!/violated|contradicted|brokenCount/.test(JSON.stringify(responses)));
    assert.equal(workshop.revealLiars(id,board.id!).walkthrough.kind,'liars');
  } finally {bank.pop();}
});

test('published truth-and-lies riddles shuffle the people and statement order and keep every type', () => {
  const entry = liarsBank[0]!;
  const draft = {...entry.puzzle,solution:Object.fromEntries(entry.puzzle.people.map((name,i) => [name,entry.puzzle.solution[i] ? 'truth' : 'lie'])),
    statements:entry.puzzle.statements.map(s => ({speaker:s.speaker,text:s.text,...s.rule}))};
  const peopleOrders = new Set<string>();
  const statementOrders = new Set<string>();
  for (let run = 0;run < 30;run++) {
    const checked = checkLiarsDraft(draft,{...liarsShape('hard'),minKinds:3});
    assert.ok(checked.ok);
    if (!checked.ok) return;
    const puzzle = checked.puzzle;
    peopleOrders.add(puzzle.people.join('|'));
    statementOrders.add(puzzle.statements.map(s => s.speaker).join('|'));
    puzzle.people.forEach((name,i) => assert.equal(puzzle.solution[i],entry.puzzle.solution[entry.puzzle.people.indexOf(name)],`${name} changed type`));
    assert.equal(solveLiars(puzzle.people,puzzle.statements,3).length,1);
  }
  assert.ok(peopleOrders.size > 5 && statementOrders.size > 5,'orders should vary between published riddles');
});
