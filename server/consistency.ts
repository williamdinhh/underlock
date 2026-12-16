import type {StudioDifficulty} from '../shared/challenge.ts';
import type {Walkthrough,WalkStep} from '../shared/walkthrough.ts';
import {countLiarsSolutionsIndependent,countSolutionsIndependent,engineSignals,independentClueStatus,independentStatementTruth,solveLiarsIndependent,solveLogicIndependent} from './independent.ts';
import {sanitizeHowToPlay} from '../shared/how-to-play.ts';
import {logicForbidden,logicHint,publicBoard} from './logic.ts';
import type {LogicPuzzle} from './logic.ts';
import {liarsHint,liarsPublic} from './liars.ts';
import type {LiarsPuzzle} from './liars.ts';
import {MAX_STEPS,buildLiarsWalkthrough,buildLogicWalkthrough} from './walkthrough.ts';

export const TOO_LONG = 'The solution needs too many steps to explain in full. Write clues that allow a shorter chain of deductions (fewer guess-and-test branches).';

/**
 * Runtime consistency gate. Before a riddle is published (and in the property tests) the server rebuilds
 * everything a player can later see (solution, walkthrough, every hint level, the public board) and checks it
 * against the independent verifier. Any failure means the draft is treated as failed and regenerated.
 */

export type GateResult<W> = {ok:true;walkthrough:W}|{ok:false;findings:string[]};

const text = (x:unknown):x is string => typeof x === 'string' && x.trim().length > 0;

function checkStepText(step:WalkStep,i:number,out:string[]):void {
  if (!text(step.title) || !text(step.summary) || !text(step.plain)) out.push(`Step ${i + 1} is missing its title, summary or plain-words text.`);
  if (!Array.isArray(step.reasoning) || !step.reasoning.length || !step.reasoning.every(text)) out.push(`Step ${i + 1} has no reasoning lines.`);
  if (step.dependsOn?.some(d => !Number.isInteger(d) || d < 0 || d >= i)) out.push(`Step ${i + 1} depends on a step that does not come before it.`);
}

/** Shared walkthrough rules; `holdsTruth` says whether a state keeps the real answer, `refuted` whether a what-if has no completion. */
function checkWalkthrough(walk:Walkthrough,kind:'logic'|'liars',holdsTruth:(step:WalkStep) => boolean,isFinal:(step:WalkStep) => boolean,refuted:(assume:WalkStep) => boolean):string[] {
  const out:string[] = [];
  if (walk.kind !== kind || !walk.steps.length) return ['The walkthrough is empty or has the wrong kind.'];
  if (!walk.intuition.length || !walk.intuition.every(text)) out.push('The walkthrough has no intuition text.');
  walk.steps.forEach((step,i) => checkStepText(step,i,out));
  const last = walk.steps[walk.steps.length - 1]!;
  if (last.kind !== 'done' || !isFinal(last)) out.push('The walkthrough does not end on the unique solution.');
  const truth = walk.steps.map(holdsTruth);
  walk.steps.forEach((step,i) => {
    if (truth[i]) return;
    // A state that loses the real answer is only allowed inside a what-if that a later contradiction refutes.
    const next = truth.findIndex((ok,j) => j > i && ok);
    if (next < 0 || walk.steps[next]!.kind !== 'contradiction') out.push(`Step ${i + 1} ("${step.title}") drops the real answer outside a refuted what-if.`);
  });
  walk.steps.forEach((step,j) => {
    if (step.kind !== 'contradiction') return;
    const assumes = (step.dependsOn ?? []).map(d => walk.steps[d]!).filter(s => s.kind === 'assume' && !holdsTruth(s));
    if (!assumes.length) out.push(`Contradiction step ${j + 1} does not follow from a false what-if.`);
    for (const assume of assumes) if (!refuted(assume)) out.push(`Contradiction step ${j + 1} claims a what-if fails, but a consistent completion exists.`);
  });
  return out;
}

export function verifyLogicWalkthrough(puzzle:LogicPuzzle,walk:Walkthrough):string[] {
  const n = puzzle.categories[0]!.values.length;
  const pos = puzzle.solution.map(row => {const out = new Array<number>(n).fill(-1);row.forEach((v,p) => {out[v] = p;});return out;});
  const logicState = (step:WalkStep) => step.state.kind === 'logic' ? step.state.possible : undefined;
  return checkWalkthrough(walk,'logic',
    step => {const p = logicState(step);return !!p && p.length === pos.length && p.every((row,c) => row.length === n && row.every((cands,v) => cands.includes(pos[c]![v]!)));},
    step => {const p = logicState(step);return !!p && p.every((row,c) => row.every((cands,v) => cands.length === 1 && cands[0] === pos[c]![v]));},
    assume => {const p = logicState(assume);return !!p && solveLogicIndependent(puzzle,1,p).length === 0;});
}

export function verifyLiarsWalkthrough(puzzle:LiarsPuzzle,walk:Walkthrough):string[] {
  const want = puzzle.solution.map(t => t ? 1 : 0);
  const states = (step:WalkStep) => step.state.kind === 'liars' ? step.state.states : undefined;
  return checkWalkthrough(walk,'liars',
    step => {const s = states(step);return !!s && s.length === want.length && s.every((v,i) => v === -1 || v === want[i]);},
    step => {const s = states(step);return !!s && s.every((v,i) => v === want[i]);},
    assume => {const s = states(assume);return !!s && solveLiarsIndependent(puzzle.people,puzzle.statements,1,s).length === 0;});
}

/** Grids used to probe the hint engine: empty, partial-correct, one to three wrong cells, solved. */
function probeGrids(puzzle:LogicPuzzle):number[][][] {
  const n = puzzle.categories[0]!.values.length, k = puzzle.categories.length;
  const blank = () => Array.from({length:k},() => new Array<number>(n).fill(-1));
  const grids:number[][][] = [blank(),puzzle.solution.map(r => [...r])];
  for (let c = 0;c < k;c++) for (let p = 0;p < n;p++) {
    const partial = blank();
    partial[c]![p] = puzzle.solution[c]![p]!;
    grids.push(partial);
    if (n > 1) {
      const wrong = blank();
      wrong[c]![p] = puzzle.solution[c]![(p + 1) % n]!;
      grids.push(wrong);
      const swapped = puzzle.solution.map(r => [...r]);
      [swapped[c]![p],swapped[c]![(p + 1) % n]] = [swapped[c]![(p + 1) % n]!,swapped[c]![p]!];
      grids.push(swapped);
    }
  }
  const half = puzzle.solution.map(r => r.map((v,p) => p % 2 ? -1 : v));
  grids.push(half);
  return grids;
}

export function verifyLogicHints(puzzle:LogicPuzzle,difficulty:StudioDifficulty):string[] {
  const out:string[] = [];
  const axis = puzzle.axis, n = puzzle.categories[0]!.values.length;
  const nameAt = (c:number,p:number) => puzzle.categories[c]!.values[puzzle.solution[c]![p]!]!;
  const positionOf = (name:string) => {
    for (let c = 0;c < puzzle.categories.length;c++) {
      const v = puzzle.categories[c]!.values.indexOf(name);
      if (v >= 0) return puzzle.solution[c]!.indexOf(v);
    }
    return -1;
  };
  for (const grid of probeGrids(puzzle)) {
    const solved = puzzle.solution.every((row,c) => row.every((v,p) => grid[c]![p] === v));
    for (let level = 1;level <= 3;level++) {
      const hint = logicHint(puzzle,grid,level,difficulty);
      if (!text(hint)) {out.push(`Level ${level} hint is empty.`);continue;}
      if (solved) {if (!/^Every cell matches/.test(hint)) out.push('A solved grid must be reported as solved.');continue;}
      if (level === 1) {
        const broken = /^Clue (\d+) cannot be true/.exec(hint);
        if (broken) {
          if (difficulty !== 'hard') out.push('Only hard boards may name a clue.');
          const idx = Number(broken[1]) - 1;
          if (independentClueStatus(puzzle,idx,grid) !== false) out.push(`Hint says clue ${idx + 1} is broken, but it is not.`);
        }
        const start = /^Start with clue (\d+)/.exec(hint);
        if (start && (Number(start[1]) < 1 || Number(start[1]) > puzzle.clues.length)) out.push('Hint points at a clue that does not exist.');
        if (difficulty !== 'hard' && /\d/.test(hint)) out.push('Harder boards must not give clue numbers in the level 1 hint.');
      } else if (level === 2) {
        const m = new RegExp(`^(.+) belongs in ${axis} (\\d+)\\.$`).exec(hint);
        if (!m || positionOf(m[1]!) !== Number(m[2]) - 1) out.push(`Level 2 hint is not a true placement: "${hint}"`);
      } else {
        const m = new RegExp(`^${axis[0]!.toUpperCase()}${axis.slice(1)} (\\d+) holds: (.+)\\.$`).exec(hint);
        const p = m ? Number(m[1]) - 1 : -1;
        const expected = p >= 0 && p < n ? puzzle.categories.map((_,c) => nameAt(c,p)).join(', ') : undefined;
        if (!m || m[2] !== expected) out.push(`Level 3 hint is not a true row: "${hint}"`);
      }
    }
  }
  return out;
}

export function verifyLiarsHints(puzzle:LiarsPuzzle,difficulty:StudioDifficulty):string[] {
  const out:string[] = [];
  const N = puzzle.people.length;
  const truthLabel = puzzle.truthLabel, lieLabel = puzzle.lieLabel;
  const right = (i:number) => puzzle.solution[i] ? 1 : 0;
  const typeOf = (name:string) => puzzle.solution[puzzle.people.indexOf(name)] ? truthLabel : lieLabel;
  const grids:number[][] = [puzzle.people.map(() => -1),puzzle.people.map((_,i) => right(i))];
  for (let i = 0;i < N;i++) {
    const partial = puzzle.people.map(() => -1);partial[i] = right(i);grids.push(partial);
    const wrong = puzzle.people.map(() => -1);wrong[i] = 1 - right(i);grids.push(wrong);
    grids.push(puzzle.people.map((_,j) => j === i ? 1 - right(j) : right(j)));
    grids.push(puzzle.people.map(() => i % 2));
  }
  for (const states of grids) {
    const solved = states.every((v,i) => v === right(i));
    for (let level = 1;level <= 3;level++) {
      const hint = liarsHint(puzzle,states,level,difficulty);
      if (!text(hint)) {out.push(`Level ${level} hint is empty.`);continue;}
      if (solved) {if (!/^Every pick matches/.test(hint)) out.push('Solved picks must be reported as solved.');continue;}
      if (level === 1) {
        const m = /^(.+)'s statement can't hold/.exec(hint);
        if (m) {
          if (difficulty !== 'hard') out.push('Only hard boards may name a speaker.');
          const entry = puzzle.statements.find(e => e.speaker === m[1]);
          const decided = states.every(v => v !== -1);
          // Judged only when everything the statement touches is decided; use the independent evaluator on a full assignment.
          if (!entry || (decided && independentStatementTruth(puzzle.people,entry,states.map(v => v === 1)) === (states[puzzle.people.indexOf(entry.speaker)] === 1))) out.push(`Hint blames ${m[1]} but that statement holds.`);
        }
      } else {
        const sentences = hint.replace(/\.$/,'').split('. ');
        if (level === 2 && sentences.length !== 1) out.push('Level 2 must state exactly one fact.');
        for (const sentence of sentences) {
          const m = /^(.+) is a (.+)$/.exec(sentence);
          if (!m || !puzzle.people.includes(m[1]!) || m[2] !== typeOf(m[1]!)) out.push(`Hint states something untrue: "${sentence}"`);
        }
      }
    }
  }
  return out;
}

/** The public board must expose neither rules, solution, nor private fields. */
export function verifyPublicClean(board:object,allowed:readonly string[],secrets:readonly string[]):string[] {
  const out:string[] = [];
  const keys = Object.keys(board).filter(k => k !== 'id');
  if (keys.some(k => !allowed.includes(k))) out.push(`Public board has unexpected fields: ${keys.filter(k => !allowed.includes(k)).join(', ')}.`);
  const json = JSON.stringify(board);
  if (/"rule"|"solution"|"t":"/.test(json)) out.push('Public board carries rule or solution data.');
  for (const secret of secrets) if (secret && json.includes(secret)) out.push('Public board leaks private text.');
  return out;
}

/** The designer's how-to line is public text: it must still pass the sanitiser it was admitted by, or the board is not clean. */
export function verifyHowToPlay(board:{howToPlay?:string},forbidden:readonly string[]):string[] {
  return board.howToPlay === undefined || sanitizeHowToPlay(board.howToPlay,forbidden) === board.howToPlay ? [] : ['The how-to text is not generic guidance.'];
}

export function gateLogic(puzzle:LogicPuzzle,difficulty:StudioDifficulty):GateResult<Walkthrough> {
  const findings:string[] = [];
  const found = solveLogicIndependent(puzzle,2);
  const n = puzzle.categories[0]!.values.length;
  const stated = puzzle.solution.map(row => {const out = new Array<number>(n).fill(-1);row.forEach((v,p) => {out[v] = p;});return out;});
  if (found.length !== 1 || JSON.stringify(found[0]) !== JSON.stringify(stated)) findings.push('The independent verifier does not find exactly the stated solution.');
  let walkthrough:Walkthrough|undefined;
  if (!findings.length) {
    try {walkthrough = buildLogicWalkthrough(puzzle,difficulty);} catch {findings.push('The walkthrough could not be built.');}
    if (walkthrough && walkthrough.steps.length >= MAX_STEPS) findings.push(TOO_LONG);
    else if (walkthrough) findings.push(...verifyLogicWalkthrough(puzzle,walkthrough));
    findings.push(...verifyLogicHints(puzzle,difficulty));
    const board = publicBoard(puzzle,difficulty);
    findings.push(...verifyPublicClean(board,['title','story','difficulty','axis','positions','categories','clues','howToPlay'],[]),...verifyHowToPlay(board,logicForbidden(puzzle.categories)));
  }
  if (findings.length || !walkthrough) {
    engineSignals.gateFailures++;
    return {ok:false,findings:findings.slice(0,6)};
  }
  return {ok:true,walkthrough};
}

export function gateLiars(puzzle:LiarsPuzzle,difficulty:StudioDifficulty):GateResult<Walkthrough> {
  const findings:string[] = [];
  const found = solveLiarsIndependent(puzzle.people,puzzle.statements,2);
  if (found.length !== 1 || JSON.stringify(found[0]) !== JSON.stringify(puzzle.solution)) findings.push('The independent verifier does not find exactly the stated solution.');
  let walkthrough:Walkthrough|undefined;
  if (!findings.length) {
    try {walkthrough = buildLiarsWalkthrough(puzzle);} catch {findings.push('The walkthrough could not be built.');}
    if (walkthrough && walkthrough.steps.length >= MAX_STEPS) findings.push(TOO_LONG);
    else if (walkthrough) findings.push(...verifyLiarsWalkthrough(puzzle,walkthrough));
    findings.push(...verifyLiarsHints(puzzle,difficulty));
    const board = liarsPublic(puzzle,difficulty);
    findings.push(...verifyPublicClean(board,['title','story','difficulty','people','truthLabel','lieLabel','statements','howToPlay'],[]),...verifyHowToPlay(board,puzzle.people));
  }
  if (findings.length || !walkthrough) {
    engineSignals.gateFailures++;
    return {ok:false,findings:findings.slice(0,6)};
  }
  return {ok:true,walkthrough};
}

export {countSolutionsIndependent,countLiarsSolutionsIndependent};
