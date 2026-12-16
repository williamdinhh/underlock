import type { MechanicPreference, PuzzleFormat, PuzzleLevel, PuzzleProfile } from '../shared/public.ts';

/** Calibration questions for Puzzle Start. Plain data and pure functions so node:test can import them. */
export type QuizCategory = 'number' | 'lying' | 'grid' | 'code' | 'ice';
export type QuizQuestion = {
  id: string;
  category: QuizCategory;
  prompt: string;
  /** Optional rows of a tiny board: S ball, * star, # wall, . empty. */
  board?: readonly string[];
  options: readonly [string, string, string, string];
  answer: number;
  why: string;
};

export const sequenceTerms = [2, 6, 12, 20] as const;
export const houseOrders = ['Red', 'Green', 'Blue'] as const;
export const secretRange = {min: 1, max: 20} as const;
export const iceBoard = ['S..', '...', '.#*'] as const;

export const quizQuestions: readonly QuizQuestion[] = [
  {id:'sequence',category:'number',prompt:'What comes next? 2, 6, 12, 20, ?',options:['28','30','32','36'],answer:1,
    why:'The gaps grow by 2 each time (4, 6, 8, 10), so the next number is 20 + 10 = 30.'},
  {id:'liars',category:'lying',
    prompt:'Ana says: "Ben is a liar." Ben says: "Ana and I are the same type." Liars always lie and truth-tellers always tell the truth. Who always tells the truth?',
    options:['Only Ana','Only Ben','Both','Neither'],answer:0,
    why:'If Ana were lying, Ben would be honest, but then his claim that they match would be false, so Ana is honest and Ben lies.'},
  {id:'houses',category:'grid',
    prompt:'Three houses stand in a row. Red is left of Blue. Green is not at either end. Which house is in the middle?',
    options:['Red','Green','Blue','Cannot tell'],answer:1,
    why:'Green cannot be at an end, so Green must be in the middle, and the order is Red, Green, Blue.'},
  {id:'secret',category:'code',
    prompt:'A secret number from 1 to 20 is even, a multiple of both 3 and 4, and bigger than 10. What is it?',
    options:['12','16','18','20'],answer:0,
    why:'A multiple of both 3 and 4 is a multiple of 12, and 12 is the only one between 11 and 20.'},
  {id:'ice',category:'ice',
    prompt:'The ball slides until it hits a wall or the edge. Which moves take it from the ball to the star?',
    board:iceBoard,options:['Right, Down','Down, Right','Down, Right, Up','Right, Left, Down'],answer:0,
    why:'Right slides to the top-right corner and Down slides on to the star, while Down first leaves the ball stuck behind the wall.'},
];

export type Favourite = 'liars' | 'code' | 'assembly' | 'ice' | 'machine';
export const favouriteOptions: readonly {id: Favourite; label: string}[] = [
  {id:'liars',label:'Work out who is lying'},
  {id:'code',label:'Crack a hidden code'},
  {id:'assembly',label:'Place tiles on a grid'},
  {id:'ice',label:'Slide across ice'},
  {id:'machine',label:'Experiment with a machine'},
];
export const favouriteFormat: Record<Favourite, PuzzleFormat> = {
  liars:'liars-board', code:'code-board', assembly:'assembly-board', ice:'drift-board', machine:'machine',
};
const categoryFormat: Record<QuizCategory, PuzzleFormat> = {
  number:'code-board', lying:'liars-board', grid:'logic-board', code:'code-board', ice:'drift-board',
};
const favouriteCategory: Partial<Record<Favourite, QuizCategory>> = {liars:'lying', code:'code', ice:'ice'};

export type QuizAnswer = {correct: boolean; ms: number; category: QuizCategory};
export const levels: readonly {id: PuzzleLevel; label: string}[] = [
  {id:'hard',label:'Hard'},{id:'expert',label:'Expert'},{id:'master',label:'Master'},
];
export const levelLabel = (level: PuzzleLevel) => levels.find(item => item.id === level)!.label;

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function levelFor(correct: number, medianMs: number): PuzzleLevel {
  if (correct >= 5 && medianMs < 20_000) return 'master';
  return correct >= 3 ? 'expert' : 'hard';
}

export function formatFor(answers: readonly QuizAnswer[], favourite?: Favourite): PuzzleFormat {
  const category = favourite && favouriteCategory[favourite];
  // A favourite we did not test, or tested and got right, wins. Otherwise follow the question the player solved fastest.
  if (favourite && (!category || answers.some(answer => answer.category === category && answer.correct))) return favouriteFormat[favourite];
  const best = answers.filter(answer => answer.correct).sort((a, b) => a.ms - b.ms)[0];
  return best ? categoryFormat[best.category] : favourite ? favouriteFormat[favourite] : 'logic-board';
}

export const paceFor: Record<PuzzleLevel, PuzzleProfile['pace']> = {hard:'expert',expert:'master',master:'master'};

export function scoreQuiz(answers: readonly QuizAnswer[], favourite?: Favourite): {correct: number; level: PuzzleLevel; format: PuzzleFormat; profile: PuzzleProfile} {
  const correct = answers.filter(answer => answer.correct).length;
  const level = levelFor(correct, median(answers.map(answer => answer.ms)));
  const format = formatFor(answers, favourite);
  return {correct, level, format, profile: buildProfile(format, level)};
}

export function buildProfile(format: PuzzleFormat, level: PuzzleLevel): PuzzleProfile {
  const mechanic: MechanicPreference = 'mix';
  return {mechanic, pace: paceFor[level], format, level};
}

/** Slide rules for the ice question: a ball moves until the next cell is a wall or off the board. */
export function slide(board: readonly string[], moves: string): {row: number; col: number} {
  let row = board.findIndex(line => line.includes('S'));
  let col = board[row].indexOf('S');
  const step: Record<string, [number, number]> = {Right:[0,1], Left:[0,-1], Down:[1,0], Up:[-1,0]};
  for (const move of moves.split(',').map(part => part.trim())) {
    const [dr, dc] = step[move];
    while (board[row + dr]?.[col + dc] !== undefined && board[row + dr][col + dc] !== '#') { row += dr; col += dc; }
  }
  return {row, col};
}
