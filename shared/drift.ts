/** A bounded sliding puzzle shared by the browser and server. */
export type DriftBoard = { title: string; rows: string[]; variant?: 'glide' | 'switchback' | 'echo' };
export type DriftDirection = 'up' | 'down' | 'left' | 'right';
export type DriftState = { x: number; y: number; collected: number; solved: boolean; phase?: 0 | 1 };
export const driftDirections: DriftDirection[] = ['up', 'down', 'left', 'right'];

const vectors: Record<DriftDirection, [number, number]> = {
  up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0],
};

export function echoSteeringReversed(board: DriftBoard, collected: number): boolean {
  return board.variant === 'echo' && (collected === 1 || collected === 2);
}

export function startDrift(board: DriftBoard): DriftState {
  for (let y = 0; y < board.rows.length; y++) {
    const x = board.rows[y].indexOf('S');
    if (x !== -1) return { x, y, collected: 0, solved: false, ...(board.variant === 'switchback' ? { phase: 0 as const } : {}) };
  }
  throw new Error('Drift board has no start');
}

export function moveDrift(board: DriftBoard, state: DriftState, direction: DriftDirection): { state: DriftState; trail: { x: number; y: number }[] } {
  const next = { ...state };
  const trail: { x: number; y: number }[] = [];
  if (next.solved || !vectors[direction]) return { state: next, trail };
  let [dx, dy] = vectors[direction];
  if (echoSteeringReversed(board, next.collected)) dx = -dx;
  while (true) {
    const x = next.x + dx, y = next.y + dy;
    const tile = board.rows[y]?.[x];
    const switchback = board.variant === 'switchback';
    if (!tile || tile === '#' || (tile === 'A' && (switchback ? next.phase === 1 : !(next.collected & 1))) ||
        (tile === 'B' && (switchback ? (next.phase ?? 0) === 0 : !(next.collected & 2))) || (tile === 'E' && next.collected !== 3)) break;
    next.x = x; next.y = y;
    trail.push({ x, y });
    if (tile === 'a') next.collected |= 1;
    if (tile === 'b') next.collected |= 2;
    if (tile === 'E') { next.solved = true; break; }
    if (switchback && tile === '+') next.phase = next.phase === 1 ? 0 : 1;
    if (tile === '+' || board.variant === 'switchback' || board.variant === 'echo') break;
  }
  return { state: next, trail };
}

/** Breadth-first search over position and collected beacons; failed moves are omitted. */
export function routeDrift(board: DriftBoard, state: DriftState): DriftDirection[] | undefined {
  if (state.solved) return [];
  const key = (s: DriftState) => `${s.x},${s.y},${s.collected},${s.phase ?? 0}`;
  const seen = new Set([key(state)]);
  const queue: { state: DriftState; path: DriftDirection[] }[] = [{ state, path: [] }];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    for (const direction of driftDirections) {
      const moved = moveDrift(board, current.state, direction).state;
      const path = [...current.path, direction];
      if (moved.solved) return path;
      const id = key(moved);
      if (!seen.has(id)) { seen.add(id); queue.push({ state: moved, path }); }
    }
  }
  return undefined;
}

export function verifyDrift(input: unknown): { ok: true; board: DriftBoard; shortestMoves: number } | { ok: false; reason: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, reason: 'Board must be an object.' };
  const value = input as Record<string, unknown>;
  if (value.variant !== undefined && value.variant !== 'glide' && value.variant !== 'switchback' && value.variant !== 'echo') return { ok: false, reason: 'Unknown movement variant.' };
  if (typeof value.title !== 'string' || !value.title.trim() || value.title.length > 100 || !Array.isArray(value.rows)) return { ok: false, reason: 'Provide a title and rows.' };
  const rows = value.rows;
  if (rows.length < 3 || rows.length > 15 || rows.some(row => typeof row !== 'string')) return { ok: false, reason: 'Board must have 3 to 15 text rows.' };
  const width = rows[0].length;
  if (width < 3 || width > 15 || rows.some(row => row.length !== width || /[^#.SEabAB+]/.test(row))) return { ok: false, reason: 'Rows must be rectangular and contain only supported tiles.' };
  const all = rows.join('');
  for (const tile of 'SEab') if ([...all].filter(c => c === tile).length !== 1) return { ok: false, reason: `Board must contain exactly one ${tile}.` };
  const board: DriftBoard = { title: value.title.trim(), rows: [...rows], ...(value.variant === undefined ? {} : { variant: value.variant as DriftBoard['variant'] }) };
  const route = routeDrift(board, startDrift(board));
  if (!route) return { ok: false, reason: 'The exit cannot be reached with both beacons.' };
  if (route.length < 5) return { ok: false, reason: 'The shortest route must take at least five moves.' };
  return { ok: true, board, shortestMoves: route.length };
}

export const driftLevels: DriftBoard[] = [
  { title: 'First Delivery', rows: [
    '#########', '#A..##..#', '#....#.E#', '#....#.##', '#b....+.#',
    '#..#...+#', '#S......#', '#..a...B#', '#########',
  ] },
  { title: 'Crosswind Depot', rows: [
    '#########', '#E..###.#', '#a...B..#', '#.#S...+#', '##....b.#',
    '##A.#.#.#', '#.+.....#', '#.#...#.#', '#########',
  ] },
  { title: 'Two Beacon Bend', rows: [
    '#########', '#.....#E#', '##.#....#', '#..#..#.#', '#bB..a#S#',
    '#.#.....#', '#.+.+...#', '##....A.#', '#########',
  ] },
];

/** Short, deterministic introductions to the alternative movement rules. */
export const driftPractice: readonly DriftBoard[] = [
  { title: 'Switchback Crossing', variant: 'switchback', rows: [
    '#########', '#S.A.a..#', '###.###.#', '#..+B.bE#', '#########',
  ] },
  { title: 'Switchback Return', variant: 'switchback', rows: [
    '#########', '#S..+B.b#', '#.#.###.#', '#aA.+..E#', '#########',
  ] },
  { title: 'Echo Alley', variant: 'echo', rows: [
    '#########', '#S.aA...#', '###.###.#', '#b..B..E#', '#########',
  ] },
  { title: 'Echo Loop', variant: 'echo', rows: [
    '#########', '#S..aA..#', '#.#.###.#', '#bB....E#', '#########',
  ] },
];
