import type { PuzzleLevel } from '../shared/public.ts';

/** Pure play-tally and recommendation logic behind "Next for you". No React and no storage access here, so node:test can import it. */
export type PlayType = 'logic' | 'liars' | 'code' | 'assembly' | 'linked' | 'escape' | 'movement' | 'sudoku' | 'machine';
export const playTypes: readonly PlayType[] = ['logic', 'liars', 'code', 'assembly', 'linked', 'escape', 'movement', 'sudoku', 'machine'];
/** Types that open without a model: the offline practice riddles, the movement courses and Mini Sudoku. */
export const offlineTypes: readonly PlayType[] = ['logic', 'liars', 'movement', 'sudoku'];

export type TallyField = 'played' | 'solved' | 'hints' | 'walkthrough' | 'tutor' | 'ms';
export type Tally = Record<TallyField, number>;
export type TallyBook = Partial<Record<PlayType, Tally>>;
const fields: readonly TallyField[] = ['played', 'solved', 'hints', 'walkthrough', 'tutor', 'ms'];
const ceiling = 1_000_000_000;

export const emptyTally = (): Tally => ({played: 0, solved: 0, hints: 0, walkthrough: 0, tutor: 0, ms: 0});
export const isPlayType = (value: unknown): value is PlayType => typeof value === 'string' && (playTypes as readonly string[]).includes(value);

/** A new book with `amount` added to one counter. Unknown types and bad amounts leave the book unchanged. */
export function bumpTally(book: TallyBook, type: unknown, field: TallyField, amount = 1): TallyBook {
  if (!isPlayType(type) || !fields.includes(field) || !Number.isFinite(amount) || amount <= 0) return book;
  const current = book[type] ?? emptyTally();
  return {...book, [type]: {...current, [field]: Math.min(ceiling, Math.round(current[field] + amount))}};
}

/** Stored text is untrusted: keep only known types and non-negative whole numbers. */
export function parseTallyBook(raw: string | null | undefined): TallyBook {
  let value: unknown;
  try { value = JSON.parse(raw ?? 'null'); } catch { return {}; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const book: TallyBook = {};
  for (const type of playTypes) {
    const entry = (value as Record<string, unknown>)[type];
    if (!entry || typeof entry !== 'object') continue;
    const tally = emptyTally();
    for (const field of fields) {
      const n = (entry as Record<string, unknown>)[field];
      if (typeof n === 'number' && Number.isFinite(n) && n >= 0) tally[field] = Math.min(ceiling, Math.round(n));
    }
    book[type] = tally;
  }
  return book;
}

/** The six quiz formats name the same types as the cards. */
export const formatToType = {
  'logic-board': 'logic', 'liars-board': 'liars', 'code-board': 'code', 'assembly-board': 'assembly',
  'linked-board': 'linked', 'escape-board': 'escape', 'drift-board': 'movement', machine: 'machine',
} as const satisfies Record<string, PlayType>;
export type RecommendableFormat = keyof typeof formatToType;

const order: readonly PuzzleLevel[] = ['hard', 'expert', 'master'];
const tenMinutes = 10 * 60_000;

/** Quick and light on help: solved at least once, at most one hint per play, under ten minutes per solve. */
function comfortable(tally: Tally): boolean {
  return tally.solved >= 1 && tally.hints <= tally.played && (tally.ms === 0 || tally.ms / tally.solved <= tenMinutes);
}

export type RankOptions = {live: boolean; favourite?: PlayType};
/** Most fitting first. Newer types score higher, the quiz favourite gets a head start, and repeats of a type you already solved fade. */
export function rankTypes(book: TallyBook, options: RankOptions): {type: PlayType; score: number}[] {
  const pool = options.live ? playTypes : offlineTypes;
  return pool.map((type, index) => {
    const tally = book[type] ?? emptyTally();
    let score = tally.played === 0 ? 3 : 0;
    if (type === options.favourite) score += 2;
    score -= Math.min(tally.played, 3) * 0.5;
    if (tally.played > 0 && tally.solved / tally.played >= 0.5) score += 0.5;
    score -= (tally.hints / Math.max(1, tally.played)) * 0.25;
    return {type, score, index};
  }).sort((a, b) => b.score - a.score || a.index - b.index).map(({type, score}) => ({type, score}));
}

/** Types whose generation request really carries a level (see `generate` in challenge.tsx). The rest ignore it, so no level is shown or adjusted for them. */
export const levelApplies: Record<PlayType, boolean> = {
  logic: true, liars: true, assembly: true, movement: true,
  code: false, linked: false, escape: false, sudoku: false, machine: false,
};

export type Recommendation = {type: PlayType; level: PuzzleLevel; reason: string; appliesLevel: boolean};

/** One level up after a comfortable solve, one down after two plays with no solve; otherwise the quiz level. */
export function levelFor(tally: Tally, base: PuzzleLevel): PuzzleLevel {
  const at = order.indexOf(base);
  if (comfortable(tally)) return order[Math.min(order.length - 1, at + 1)]!;
  if (tally.played >= 2 && tally.solved === 0) return order[Math.max(0, at - 1)]!;
  return base;
}

function reasonFor(tally: Tally, level: PuzzleLevel, base: PuzzleLevel, isFavourite: boolean, applies: boolean): string {
  if (tally.played === 0) return isFavourite ? 'It matches your quiz result and you have not tried it yet.' : 'You have not tried this type yet.';
  if (applies && level !== base && comfortable(tally)) return 'You solved this type with little help, so this one is a level up.';
  if (applies && level !== base) return 'You have played this type twice without a solve, so this one is a level easier.';
  return 'Picked from what you have played so far.';
}

/** The deterministic pick. `offset` walks down the ranking for "Different one". */
export function recommend(book: TallyBook, options: {live: boolean; profile?: {format?: RecommendableFormat; level?: PuzzleLevel}; offset?: number}): Recommendation {
  const favourite = options.profile?.format ? formatToType[options.profile.format] : undefined;
  const ranked = rankTypes(book, {live: options.live, favourite});
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const type = ranked[offset % ranked.length]!.type;
  const base = options.profile?.level ?? 'expert';
  const tally = book[type] ?? emptyTally();
  const appliesLevel = levelApplies[type];
  const level = appliesLevel ? levelFor(tally, base) : base;
  const reason = comfortable(tally) && !appliesLevel ? 'You solved this type with little help, so it is worth another go.' : reasonFor(tally, level, base, type === favourite, appliesLevel);
  return {type, level, reason, appliesLevel};
}
