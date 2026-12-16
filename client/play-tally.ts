import { bumpTally, parseTallyBook, type TallyBook, type TallyField } from './next-for-you.ts';

const tallyKey = 'underlock-play-tally';
/** Fired on window after every write so an open Create panel can re-read the tally. */
export const tallyEvent = 'underlock-tally';

export function loadTally(): TallyBook {
  try { return parseTallyBook(localStorage.getItem(tallyKey)); } catch { return {}; }
}

/** Count one board event for a puzzle type. Never throws and never calls the server. */
export function recordTally(type: unknown, field: TallyField, amount = 1) {
  try {
    const next = bumpTally(loadTally(), type, field, amount);
    localStorage.setItem(tallyKey, JSON.stringify(next));
    window.dispatchEvent(new Event(tallyEvent));
  } catch { /* The tally is a hint for recommendations, not state the game needs. */ }
}
