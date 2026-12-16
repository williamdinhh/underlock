import type { Game, Provenance, VerifiedCheck } from '../shared/public.ts';

const checkNames: Record<VerifiedCheck, string> = {
  engine: 'code',
  'second-verifier': 'a second checker',
  'blind-solver': 'an AI solver',
  'tool-assisted-solver': 'an AI solver using tools',
  reviewer: 'an AI reviewer',
};
const checkOrder = Object.keys(checkNames) as VerifiedCheck[];

/** "code, a second checker and an AI solver". Names only the checks the server reported, in a fixed order, once each. */
export function checkedBy(verifiedBy: readonly VerifiedCheck[] | undefined): string | undefined {
  const names = checkOrder.filter(check => verifiedBy?.includes(check)).map(check => checkNames[check]);
  if (!names.length) return undefined;
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

const who: Record<Provenance, string> = {
  'ai-designed': 'Designed by AI',
  'code-generated': 'Built by code',
  'workshop-bank': 'From the workshop bank',
  starter: 'Workshop starter',
  practice: 'Practice puzzle (hand-written)',
  'player-supplied': 'Supplied by you',
};

/**
 * One plain line saying who made a puzzle and which checks really ran. The checks come from `verifiedBy`
 * (what the server reports it ran), never from the provenance alone: a missing list claims no check.
 */
export function originLabel(origin: {provenance?: Provenance; verifiedBy?: readonly VerifiedCheck[]; repaired?: boolean}): string | undefined {
  if (!origin.provenance) return undefined;
  const checks = checkedBy(origin.verifiedBy);
  const repaired = origin.provenance === 'ai-designed' && origin.repaired ? ' · clues repaired by code' : '';
  return `${who[origin.provenance]}${checks ? ` · checked by ${checks}` : ''}${repaired}`;
}

/** The legacy `source` only says seed or generated, so it is used only to recognise the untouched starter. */
export function gameOrigin(game: Game): {provenance?: Provenance; verifiedBy?: VerifiedCheck[]; repaired?: boolean} {
  return {provenance: game.provenance ?? (game.source === 'seed' ? 'starter' : undefined), verifiedBy: game.verifiedBy, repaired: game.repaired};
}
