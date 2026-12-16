import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Workshop} from '../server/workshop.ts';
import {logicBank} from '../server/logic-bank.ts';
import {checkLogicDraft,createLogic,parseModelJson,isSolved,logicHint,publicBoard,shapeFor,solveLogic,violatedClues} from '../server/logic.ts';
import type {LogicPuzzle} from '../server/logic.ts';
import {ModelBudget,ModelPool} from '../server/model.ts';
import type {ModelRequest,ModelResponse,ModelTransport} from '../server/model.ts';
import {beforeEach} from 'node:test';
import {processRecent} from '../server/variety.ts';
beforeEach(() => processRecent.clear());


const hard = logicBank[0]!.puzzle;

function draftOf(puzzle:LogicPuzzle,extra:Record<string,unknown>[] = []) {
  const n = puzzle.categories[0]!.values.length;
  return {
    title:puzzle.title,story:puzzle.story,axis:puzzle.axis,categories:puzzle.categories,
    solution:Array.from({length:n},(_,p) => puzzle.solution.map((row,c) => puzzle.categories[c]!.values[row[p]!])),
    clues:[...puzzle.clues.map(clue => ({text:clue.text,...clue.rule})),...extra],
  };
}

const lenient = {...shapeFor('hard'),minClues:4,minKinds:3};

test('every bank riddle has exactly one solution and no redundant clue', () => {
  for (const {puzzle} of logicBank) {
    const rules = puzzle.clues.map(clue => clue.rule);
    assert.equal(solveLogic(puzzle.categories,rules,3).length,1,puzzle.title);
    puzzle.clues.forEach((_,i) => assert.ok(solveLogic(puzzle.categories,rules.filter((__,j) => j !== i),2).length > 1,`${puzzle.title} clue ${i + 1} is redundant`));
    const shape = shapeFor(logicBank.find(item => item.puzzle === puzzle)!.difficulty);
    assert.equal(checkLogicDraft(draftOf(puzzle),shape).ok,true,puzzle.title);
  }
});

test('draft checks reject false, ambiguous and degenerate clues and prune redundant ones', () => {
  const falseClue = checkLogicDraft(draftOf(hard,[{text:'Ada keeps the blue lamp.',t:'same',a:'Ada',b:'Blue'}]),lenient);
  assert.equal(falseClue.ok,false);
  const fewer = draftOf(hard);
  fewer.clues = fewer.clues.slice(0,4);
  const ambiguous = checkLogicDraft(fewer,lenient);
  assert.ok(!ambiguous.ok && /more than one solution/.test(ambiguous.findings[0]!));
  const sameCategory = checkLogicDraft(draftOf(hard,[{text:'Ada and Bram are together.',t:'same',a:'Ada',b:'Bram'}]),lenient);
  assert.ok(!sameCategory.ok && /different categories/.test(sameCategory.findings[0]!));
  const redundant = checkLogicDraft(draftOf(hard,[{text:'Cleo tends the blue lamp.',t:'same',a:'Cleo',b:'Blue'}]),lenient);
  assert.ok(redundant.ok && redundant.pruned >= 0);
  const outOfRange = draftOf(hard);
  outOfRange.categories = [...outOfRange.categories.slice(0,2)];
  assert.equal(checkLogicDraft(outOfRange,lenient).ok,false);
});

test('grid checks name the clues a partial grid breaks and hints get more specific', () => {
  const empty = hard.categories.map(c => new Array<number>(c.values.length).fill(-1));
  assert.deepEqual(violatedClues(hard,empty),[]);
  const solved = hard.solution.map(row => [...row]);
  assert.ok(isSolved(hard,solved));
  assert.deepEqual(violatedClues(hard,solved),[]);
  const swapped = solved.map(row => [...row]);
  [swapped[0]![0],swapped[0]![1]] = [swapped[0]![1]!,swapped[0]![0]!];
  assert.ok(!isSolved(hard,swapped));
  assert.ok(violatedClues(hard,swapped).length > 0);
  assert.match(logicHint(hard,empty,1),/Start with clue|Look for the clue/);
  assert.match(logicHint(hard,empty,2),/belongs in tower \d/);
  assert.match(logicHint(hard,empty,3),/Tower \d holds:/);
  assert.match(logicHint(hard,swapped,1),/cannot be true/);
});

test('the public board never carries rules or the solution', () => {
  const board = publicBoard(hard,'hard');
  assert.deepEqual(Object.keys(board).sort(),['axis','categories','clues','difficulty','positions','story','title']);
  const text = JSON.stringify(board);
  assert.ok(!/"rule"|"solution"|"t":"/.test(text));
});

function scripted(designs:unknown[],solverGrids:string[][][]):ModelTransport & {requests:ModelRequest[]} {
  const requests:ModelRequest[] = [];
  let design = 0, solve = 0;
  return {
    model:'stub',requests,
    async complete(request):Promise<ModelResponse> {
      requests.push(request);
      if (request.tools?.length) {
        const grid = solverGrids[Math.min(solve++,solverGrids.length - 1)]!;
        return {message:{role:'assistant',content:'Working it out from the clues.',tool_calls:[{id:`c${solve}`,type:'function',function:{name:'submit_solution',arguments:JSON.stringify({grid})}}]}};
      }
      return {message:{role:'assistant',content:JSON.stringify(designs[Math.min(design++,designs.length - 1)])}};
    },
  };
}

const rows = (puzzle:LogicPuzzle) => draftOf(puzzle).solution;

test('createLogic publishes only a riddle a blind solver cracks, and the solver never sees rules', async () => {
  const transport = scripted([draftOf(hard)],[rows(hard)]);
  const context = {transport,pool:new ModelPool(),budget:new ModelBudget({maxCalls:20,timeoutMs:10_000})};
  const result = await createLogic(context,'hard');
  assert.ok(result.puzzle && result.board);
  assert.equal(result.steps.at(-1)?.verdict,'match');
  const solverRequest = transport.requests.find(request => request.tools?.length)!;
  const solverText = JSON.stringify(solverRequest.messages);
  assert.ok(!/"t":"|"rule"|"solution"/.test(solverText));
  assert.ok(solverText.includes(hard.clues[0]!.text));
  context.budget.dispose();
});

test('createLogic revises once after a blind failure and gives up if it fails again', async () => {
  const wrong = rows(hard).map(row => [...row].reverse());
  const transport = scripted([draftOf(hard)],[wrong,wrong,wrong,wrong,wrong,wrong,wrong,wrong]);
  const context = {transport,pool:new ModelPool(),budget:new ModelBudget({maxCalls:40,timeoutMs:10_000})};
  const result = await createLogic(context,'hard');
  assert.equal(result.puzzle,undefined);
  const designCalls = transport.requests.filter(request => !request.tools?.length);
  assert.equal(designCalls.length,2);
  assert.match(JSON.stringify(designCalls[1]!.messages),/blind solver reading only the clue text could not solve/);
  context.budget.dispose();
});

test('practice riddles play end to end through the workshop with gated walkthroughs', () => {
  const workshop = new Workshop();
  const {id} = workshop.session();
  const created = workshop.practiceLogic(id);
  assert.equal(created.source,'bank');
  const board = created.logic!;
  assert.ok(board.id && !('solution' in board));
  const empty = board.categories.map(c => new Array<number>(c.values.length).fill(-1));
  assert.throws(() => workshop.revealLogic(id,board.id!),/hint before/);
  assert.throws(() => workshop.guessLogic(id,board.id!,[[0,0,0,0],[0,1,2,3],[0,1,2,3]]),/at most once/);
  const first = workshop.guessLogic(id,board.id!,empty);
  assert.equal(first.matched,false);
  assert.match(workshop.hintLogic(id,board.id!,empty).text,/Start with clue|Look for the clue/);
  const reveal = workshop.revealLogic(id,board.id!);
  const check = workshop.guessLogic(id,board.id!,reveal.grid);
  assert.equal(check.matched,true);
  assert.equal(check.attempts,2);
  assert.throws(() => workshop.guessLogic(id,'unknown-board',empty),/no longer active/);
  const next = workshop.practiceLogic(id);
  assert.notEqual(next.logic!.title,board.title);
});

test('model JSON parsing tolerates fences and surrounding prose but rejects truncated output', () => {
  const object = {title:'T',n:[1,2]};
  assert.deepEqual(parseModelJson(JSON.stringify(object)),object);
  assert.deepEqual(parseModelJson('```json\n' + JSON.stringify(object) + '\n```'),object);
  assert.deepEqual(parseModelJson('Here is the riddle:\n' + JSON.stringify(object) + '\nHope that helps!'),object);
  assert.throws(() => parseModelJson('{"title":"cut off","n":[1,'));
  assert.throws(() => parseModelJson(''));
});

const NO_CHECKS = {status:429,message:'No checks left. Use a hint or open the walkthrough.'};
const wrongGrid = (puzzle:LogicPuzzle) => {
  const grid = puzzle.solution.map(row => [...row]);
  [grid[0]![0],grid[0]![1]] = [grid[0]![1]!,grid[0]![0]!];
  return grid;
};
/** Practice riddles are served in random order, so draw until the wanted one comes up. */
function practiceAt(workshop:Workshop,id:string,index:number) {
  const wanted = logicBank[index]!;
  for (let i = 0;i < 200;i++) {
    const board = workshop.practiceLogic(id).logic!;
    if (index === logicBank.length - 1 && wanted.difficulty !== 'hard' && wanted.difficulty !== 'expert') {
      if (board.difficulty === wanted.difficulty) return board;
    } else if (board.title === wanted.puzzle.title && board.difficulty === wanted.difficulty) return board;
  }
  throw new Error('wanted practice riddle never came up');
}

test('hard keeps per-clue detail and unlimited checks', () => {
  const workshop = new Workshop();
  const {id} = workshop.session();
  const board = practiceAt(workshop,id,0);
  assert.equal(board.difficulty,'hard');
  for (let i = 0;i < 20;i++) {
    const result = workshop.guessLogic(id,board.id!,wrongGrid(hard));
    assert.ok(Array.isArray(result.violated) && result.violated.length > 0);
    assert.equal(result.checksLeft,undefined);
    assert.equal(result.brokenCount,undefined);
  }
});

test('expert reveals only how many clues are broken and allows exactly 12 checks', () => {
  const workshop = new Workshop();
  const {id} = workshop.session();
  const board = practiceAt(workshop,id,2);
  assert.equal(board.difficulty,'expert');
  const puzzle = logicBank[2]!.puzzle;
  const seen:string[] = [];
  assert.throws(() => workshop.revealLogic(id,board.id!),{status:409});
  for (let i = 0;i < 12;i++) {
    const result = workshop.guessLogic(id,board.id!,wrongGrid(puzzle));
    seen.push(JSON.stringify(result));
    assert.equal(result.matched,false);
    assert.ok(typeof result.brokenCount === 'number' && result.brokenCount > 0);
    assert.equal(result.checksLeft,11 - i);
    assert.equal(result.attempts,i + 1);
  }
  assert.ok(!seen.some(text => /violated|contradicted/.test(text)));
  assert.throws(() => workshop.guessLogic(id,board.id!,wrongGrid(puzzle)),NO_CHECKS);
  const reveal = workshop.revealLogic(id,board.id!);
  assert.equal(reveal.walkthrough.kind,'logic');
  assert.ok(reveal.walkthrough.steps.length > 1);
  assert.ok(!/"rule"|"solution"/.test(JSON.stringify(reveal)));
});

test('master reveals only matched, allows exactly 5 checks, and no sequence of guesses and hints leaks clue numbers', () => {
  const bank = logicBank as unknown as {difficulty:string;puzzle:LogicPuzzle}[];
  bank.push({difficulty:'master',puzzle:bank[2]!.puzzle});
  try {
    const workshop = new Workshop();
    const {id} = workshop.session();
    const board = practiceAt(workshop,id,bank.length - 1);
    assert.equal(board.difficulty,'master');
    const puzzle = bank[2]!.puzzle;
    const responses:unknown[] = [];
    // Hints do not act as a checker: level 1 names no clue even for a grid that breaks one.
    const hint = workshop.hintLogic(id,board.id!,wrongGrid(puzzle));
    responses.push(hint);
    assert.doesNotMatch(hint.text,/[Cc]lue \d|cannot be true/);
    assert.match(hint.text,/Look for the clue/);
    for (let i = 0;i < 5;i++) {
      const result = workshop.guessLogic(id,board.id!,i % 2 ? wrongGrid(puzzle) : puzzle.categories.map(c => c.values.map(() => -1)));
      responses.push(result);
      assert.deepEqual(Object.keys(result).sort(),['attempts','checksLeft','matched']);
      assert.equal(result.checksLeft,4 - i);
    }
    assert.throws(() => workshop.guessLogic(id,board.id!,wrongGrid(puzzle)),NO_CHECKS);
    responses.push(workshop.hintLogic(id,board.id!,wrongGrid(puzzle)),workshop.hintLogic(id,board.id!,wrongGrid(puzzle)));
    const text = JSON.stringify(responses);
    assert.ok(!/violated|contradicted|brokenCount/.test(text));
    assert.equal(workshop.revealLogic(id,board.id!).walkthrough.kind,'logic');
  } finally {bank.pop();}
});

test('published riddles never list values in solution order, so picking options as shown cannot win', () => {
  const base = draftOf(hard);
  // Worst case: the designer lists every category's values exactly in position order.
  const ordered = {...base,categories:base.categories.map((category,c) => ({name:category.name,values:hard.solution[c]!.map(v => category.values[v]!)}))};
  let identityWins = 0;
  for (let run = 0;run < 30;run++) {
    const checked = checkLogicDraft(ordered,{...shapeFor('hard'),minClues:4,minKinds:3});
    assert.ok(checked.ok);
    if (!checked.ok) return;
    const puzzle = checked.puzzle;
    const identity = puzzle.categories.map(category => category.values.map((_,i) => i));
    if (isSolved(puzzle,identity)) identityWins++;
    // The riddle itself is unchanged: every value is still in the same position and the clues still have one solution.
    assert.equal(solveLogic(puzzle.categories,puzzle.clues.map(clue => clue.rule),3).length,1);
    puzzle.categories.forEach((category,c) => category.values.forEach((name,v) => {
      const original = base.solution.findIndex(row => row[c] === name);
      assert.equal(puzzle.solution[c]!.indexOf(v),original,`${name} moved`);
    }));
  }
  assert.ok(identityWins <= 1,`the identity grid solved ${identityWins} of 30 shuffled riddles`);
});
