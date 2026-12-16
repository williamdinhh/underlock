/**
 * Solution walkthroughs: a step-by-step, fully mapped-out reasoning trace for a solved puzzle, followed by the
 * intuition (what to look for next time). The server builds these deterministically from the private rules;
 * the client only renders them. A walkthrough is only ever sent after the player used a hint or solved the puzzle.
 */

/** Logic grid state: possible[category][value] = positions (0-based) that value could still occupy. One entry means known. */
export type LogicWalkState = {kind:'logic';possible:number[][][]};

/** Truth/lie state: states[person] = 1 truth-teller, 0 liar, -1 unknown. `assumed` lists people currently being tested. */
export type LiarsWalkState = {kind:'liars';states:number[];assumed:number[]};

/** Spatial assembly state: slots[position] = piece id that is certain there, or null. */
export type AssemblyWalkState = {kind:'assembly';slots:(string|null)[];remaining:number};

export type WalkState = LogicWalkState|LiarsWalkState|AssemblyWalkState;

export type WalkStep = {
  /** Short heading, for example "Clue 3 pins down the owl" or "Assume Tenzin is a Monk". */
  title:string;
  /** One line: what changed in this step ("Ada can only be in tower 3 now"). Shown in the Quick view. */
  summary:string;
  /**
   * The full reasoning, one plain sentence per entry, in the order a person would think it:
   * what the clue says, what each possibility would imply, why the bad ones fail, what is left.
   * Aim for 3 to 6 lines on a real deduction, not one terse line.
   */
  reasoning:string[];
  /** The same idea in everyday words (a picture or analogy), 1 to 3 sentences. Shown in the "In everyday words" view. */
  plain:string;
  /** Why this move is allowed: the logical rule used, in one or two sentences. Shown under "Why this works". */
  why?:string;
  /** A quick way for the reader to test the conclusion themselves ("If Ada were in tower 1, Cleo would need tower 0, which does not exist."). */
  check?:string;
  /** Indices (0-based) of earlier steps whose results this step relies on, so the reader can trace the chain. */
  dependsOn?:number[];
  /** 1-based clue or statement number to highlight, when this step uses one. */
  clue?:number;
  /** 'assume' opens a what-if, 'contradiction' closes it, 'deduce' is a normal inference, 'done' is the final answer. */
  kind:'deduce'|'assume'|'contradiction'|'done';
  state:WalkState;
};

export type Walkthrough = {
  kind:'logic'|'liars'|'assembly';
  steps:WalkStep[];
  /**
   * The takeaway in plain language, 4 to 6 bullets: where to look first and why, the key insight that cracked it,
   * how to find it yourself next time, a common trap, and a shortcut. Longer and more helpful than a summary.
   */
  intuition:string[];
};
