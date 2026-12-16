import type {Game,Provenance,VerifiedCheck} from './public.ts';
import type {DriftBoard} from './drift.ts';

export type ChallengeInput =
  | {mode:'teaser';prompt:string;answer?:string}
  | {mode:'machine';spec:unknown}
  | {mode:'idea';prompt:string};

export type ChallengeStep = {
  label:string;
  observation:string;
  evidence?:string;
  deductions?:ChallengeDeduction[];
  placement?:string[];
  verdict?:'match'|'miss'|'unverified';
  game?:Game;
};

export type ChallengeDeduction = {clue:string;deduction:string};

export type ChallengeResult = {
  status:'verified'|'unverified'|'unsolved';
  steps:ChallengeStep[];
  answer?:string;
  summary:string;
  readyToken?:string;
  provenance?:Provenance;
  verifiedBy?:VerifiedCheck[];
  modelCalls?:number;
};

export type CodeBoard = {
  title:string;
  clues:{digits:string;inPlace:number;present:number}[];
  difficulty:'expert'|'master';
  stage?:1|2;
  sharedDigits?:string;
};

export type CodeDeduction = {clue:CodeBoard['clues'][number];before:number;remaining:number};
/** `tipBy` says whether a model wrote the tip or a fixed sentence was used because the model was unavailable or its text was rejected. */
export type CodeCoach = {clue:CodeBoard['clues'][number];actualInPlace:number;actualPresent:number;tip:string;tipBy?:'ai'|'template'};

export type StudioDifficulty = 'hard'|'expert'|'master'|'impossible';

export type AssemblyBoard = {
  id?:string;
  title:string;
  difficulty:StudioDifficulty;
  pieces:{id:string;label:string}[];
  clues:string[];
  columns:2|3;
  experience?:'escape';
};

export type LogicBoard = {
  id?:string;
  title:string;
  story:string;
  difficulty:StudioDifficulty;
  axis:string;
  positions:number;
  categories:{name:string;values:string[]}[];
  clues:string[];
  /** Optional short guidance the AI designer wrote, already sanitised by the server. Absent for bank and offline puzzles. */
  howToPlay?:string;
};

export type LiarsBoard = {
  id?:string;
  title:string;
  story:string;
  difficulty:StudioDifficulty;
  people:string[];
  truthLabel:string;
  lieLabel:string;
  statements:{speaker:string;text:string}[];
  /** Optional short guidance the AI designer wrote, already sanitised by the server. Absent for bank and offline puzzles. */
  howToPlay?:string;
};

/** Player picks: states[person] = 1 truth-teller, 0 liar, -1 undecided. */
export type LiarsStates = number[];
/**
 * Check feedback depends on difficulty (enforced by the server): hard names the contradicted speakers; expert gives only
 * brokenCount and 12 checks; master and impossible give only matched and 5 checks.
 */
export type LiarsCheck = {matched:boolean;contradicted?:string[];brokenCount?:number;attempts:number;checksLeft?:number};

/** Player grid: grid[category][position] = value index, or -1 when empty. */
export type LogicGrid = number[][];
/** Same policy as LiarsCheck: violated clue numbers only on hard; expert gives brokenCount; master gives neither. */
export type LogicCheck = {matched:boolean;violated?:number[];brokenCount?:number;attempts:number;checksLeft?:number};

export type CodeCreation = {
  status:'verified'|'unsolved';
  source?:'bank';
  summary:string;
  steps:ChallengeStep[];
  board?:CodeBoard & {id:string};
  assembly?:AssemblyBoard;
  logic?:LogicBoard;
  liars?:LiarsBoard;
  drift?:DriftBoard;
  readyToken?:string;
  trial?:{stage:number;total:number};
  /** Server-set. Show these, not `source`, to say who designed the puzzle and what checked it. */
  provenance?:Provenance;
  verifiedBy?:VerifiedCheck[];
  modelCalls?:number;
  /** True when code replaced or added clues after the model's draft failed a check. */
  repaired?:boolean;
};
