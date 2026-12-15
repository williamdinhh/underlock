import type {Game} from './public.ts';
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
};

export type CodeBoard = {
  title:string;
  clues:{digits:string;inPlace:number;present:number}[];
  difficulty:'expert'|'master';
  stage?:1|2;
  sharedDigits?:string;
};

export type CodeDeduction = {clue:CodeBoard['clues'][number];before:number;remaining:number};
export type CodeCoach = {clue:CodeBoard['clues'][number];actualInPlace:number;actualPresent:number;tip:string};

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
};

/** Player picks: states[person] = 1 truth-teller, 0 liar, -1 undecided. */
export type LiarsStates = number[];
export type LiarsCheck = {matched:boolean;contradicted:string[];attempts:number};

/** Player grid: grid[category][position] = value index, or -1 when empty. */
export type LogicGrid = number[][];
export type LogicCheck = {matched:boolean;violated:number[];attempts:number};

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
};
