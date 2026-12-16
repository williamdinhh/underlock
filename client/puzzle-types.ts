import type { MechanicPreference, PuzzleFormat } from '../shared/public.ts';

/** One plain-language description per puzzle type, shared by the Create cards, the Puzzle map, the quiz and Settings. */
export type PuzzleInfo = {name: string; plural: string; title: string; does: string; how: string};

export const puzzleInfo = {
  logic: {name:'Logic riddle',plural:'Logic riddles',title:'Fill a logic grid',
    does:'Use the clues to put every item in its one place.',how:'Skill: deduction. Each item belongs in exactly one place.'},
  liars: {name:'Truth and lies',plural:'Truth and lies puzzles',title:'Find who lies',
    does:'Work out who always tells the truth and who always lies.',how:'Skill: case analysis. Test each guess against what everyone says.'},
  code: {name:'Code puzzle',plural:'Code puzzles',title:'Crack a code',
    does:'Find a hidden 5-digit code.',how:'Skill: elimination. Each clue says how many digits are right.'},
  assembly: {name:'Assembly puzzle',plural:'Assembly puzzles',title:'Place the tiles',
    does:'Put every tile in its spot on the grid.',how:'Skill: spatial reasoning. Position clues say what sits above, beside or between.'},
  linked: {name:'Linked locks',plural:'Linked locks',title:'Open two linked locks',
    does:'Crack two codes, one after the other.',how:'The first code unlocks digits that the second code uses.'},
  escape: {name:'Escape route',plural:'Escape routes',title:'Run an escape route',
    does:'Pass three stations in a row.',how:'Each station unlocks the next, and the last one is a 3D machine.'},
  movement: {name:'Movement puzzle',plural:'Movement puzzles',title:'Slide to the exit',
    does:'Slide across ice, flip gates and reach the exit.',how:'Skill: planning ahead. You only stop at a wall, so think before each move.'},
  sudoku: {name:'Mini Sudoku',plural:'Mini Sudoku',title:'Fill a mini Sudoku',
    does:'Complete a small number grid.',how:'Skill: elimination. Each row, column and box holds every number once.'},
  machine: {name:'3D machine',plural:'3D machines',title:'Experiment with a machine',
    does:'Try the controls of a 3D machine to find its hidden rule.',how:'Skill: experiment. Change one thing at a time and watch what happens.'},
  trial: {name:'Impossible route',plural:'Impossible routes',title:'Cross the impossible route',
    does:'Make your way through three hard stations.',how:'Each station is a different kind of puzzle.'},
  teaser: {name:'Brain teaser',plural:'Brain teasers',title:'Solve a brain teaser',
    does:'Work through a short set of clues.',how:'Skill: deduction. Use the scratch pad to track your thinking.'},
} as const satisfies Record<string, PuzzleInfo>;

/** The quiz recommends one of these formats; each one is a type above. */
export const formatInfo: Record<PuzzleFormat, PuzzleInfo> = {
  'logic-board': puzzleInfo.logic,
  'liars-board': puzzleInfo.liars,
  'code-board': puzzleInfo.code,
  'assembly-board': puzzleInfo.assembly,
  'drift-board': puzzleInfo.movement,
  machine: puzzleInfo.machine,
};

/** The four 3D-machine variants the server understands; only the wording is user facing. */
export const machineTypes: Record<MechanicPreference, {label: string; description: string}> = {
  mix: {label:'Any machine',description:'A different kind of machine each time.'},
  sequence: {label:'Order machines',description:'The order of your moves matters.'},
  routing: {label:'Routing machines',description:'Send a signal down the right path.'},
  hybrid: {label:'Mixed machines',description:'Both the route and the order matter.'},
  balance: {label:'Balance machines',description:'Raise and lower a reading.'},
};
