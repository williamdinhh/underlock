import { puzzleInfo } from './puzzle-types.ts';

/** Types that have a how-to panel. Pure data so node:test can import it. */
export type HowToType = 'logic' | 'liars' | 'code' | 'assembly' | 'linked' | 'escape' | 'movement' | 'sudoku' | 'teaser' | 'machine';
export type HowTo = {summary: string; bullets: string[]};

const hints = 'Hint gives a nudge, up to three times.';
const tutor = 'With AI on, a tutor can answer questions about the walkthrough.';

/** Deterministic text per type. `live` adds the tutor line only where a tutor exists (logic, truth and lies, assembly). */
export function howToPlay(type: HowToType, live = false): HowTo {
  const withTutor = (lines: string[]) => live ? [...lines, tutor] : lines;
  switch (type) {
    case 'logic': return {summary: puzzleInfo.logic.does, bullets: withTutor([
      'Pick a value in each cell. A value can be used once in each row.',
      'Select a clue to highlight the items it mentions.',
      `Check riddle says which clues your grid breaks, or how many on harder levels. ${hints}`,
      'After a hint or a solve, Reveal walkthrough explains the reasoning step by step.'])};
    case 'liars': return {summary: puzzleInfo.liars.does, bullets: withTutor([
      'Mark each person as someone who tells the truth or someone who lies.',
      'Select a statement to highlight who it talks about.',
      `Check riddle says which statements clash with your picks, or how many on harder levels. ${hints}`,
      'After a hint or a solve, Reveal walkthrough explains the reasoning step by step.'])};
    case 'code': return {summary: puzzleInfo.code.does, bullets: [
      'Every digit in the code is different. Type your guess and press Check code.',
      'Each clue is a guess. In place means right digit, right spot. Present counts every right digit, including those in place.',
      'Guesses are limited. Get a hint to see how one clue narrows the code. The clue coach then compares your guess with a clue for free.',
      'After a hint or a solve, Reveal walkthrough shows how the clues fit together.']};
    case 'linked': return {summary: puzzleInfo.linked.does, bullets: [
      'Solve the first lock like a code puzzle: every digit is different and each clue counts digits in place and present.',
      'The second lock uses the same digits in a different order.',
      `Guesses are limited. ${hints.replace('Hint gives a nudge', 'Hint shows how a clue narrows the code')}`]};
    case 'assembly': return {summary: puzzleInfo.assembly.does, bullets: withTutor([
      'Choose a piece, then choose a position. Choosing a placed piece moves it. Undo takes a move back.',
      'Each clue says what sits above, beside or between.',
      'Check arrangement tells you if a clue is missed. Guesses are limited. Hint gives a nudge, up to three times.',
      'After a hint or a solve, Reveal walkthrough explains the placement.'])};
    case 'escape': return {summary: puzzleInfo.escape.does, bullets: [
      'Solve each station to unlock the next one. The last station is a 3D machine.',
      'Boards use their own clues and Check buttons. On the machine, press its controls and read each response.',
      'Hint and Reset stay nearby. A solved station cannot be replayed.']};
    case 'movement': return {summary: puzzleInfo.movement.does, bullets: [
      'Use the arrow buttons or the arrow keys. The ball keeps sliding until it meets a wall.',
      'Plan each slide, flip any gates and bring the ball to the exit. Undo and Reset are always available.',
      'Next move hint shows one direction on a route that works from where you are.']};
    case 'sudoku': return {summary: puzzleInfo.sudoku.does, bullets: [
      'Select an empty cell, then a number. Each row, column and 2 by 2 box holds 1 to 4 once.',
      'Check grid tells you if the grid is right. Hint points at a mistake or fills one cell. Reset starts the grid again.']};
    case 'teaser': return {summary: 'Solve a brain teaser, or paste your own for the AI solver.', bullets: [
      'Read the clues. Each guess shows how many digits are in place and how many are present.',
      'Use the scratch pad to mark possible digits. Check answer tells you if you found the lock.',
      'Your own teaser is attempted by the AI solver, separately from you.']};
    case 'machine': return {summary: puzzleInfo.machine.does, bullets: [
      'Press the controls, or select a part in the 3D view. Each press shows a response.',
      'Compare what changed. The hidden rule is found by trying things, not by reading.',
      'Hint offers one experiment. Reset puts the machine back. The Journal keeps every move.']};
  }
}

const seenKey = 'underlock-howto-seen';
export const howToTypes: readonly HowToType[] = ['logic','liars','code','assembly','linked','escape','movement','sudoku','teaser','machine'];

/** Types whose panel has already opened once, read defensively from stored text. */
export function parseSeen(raw: string | null | undefined): HowToType[] {
  try {
    const value: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(value) ? howToTypes.filter(type => value.includes(type)) : [];
  } catch { return []; }
}
export const isFirstView = (seen: readonly HowToType[], type: HowToType) => !seen.includes(type);
export const markSeen = (seen: readonly HowToType[], type: HowToType): HowToType[] => seen.includes(type) ? [...seen] : [...seen, type];
export {seenKey};
