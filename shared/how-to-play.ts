/**
 * Short "how to play" text an AI designer may write for its own puzzle. It is untrusted model output that reaches the public board,
 * so it is accepted only when it is plain generic guidance. Anything else is dropped and the client shows its template instead.
 */
export const HOW_TO_PLAY_MAX = 240;
export const HOW_TO_PLAY_SENTENCES = 3;

const unsafeChars = /[\p{Cc}\p{Cf}<>{}[\]`\\|@]/u;
const link = /https?:|www\.|:\/\//i;
// Words that make text read as an instruction to a model or a reveal of the answer, not as guidance for a player.
const instructionLike = /\b(ignore|disregard|forget|override|bypass|system|prompt|instructions?|assistant|developer|jailbreak|you are (?:now|an?|the)|you must|act as|reveal|the answer|the solution|answer is|solution is)\b/i;

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * `forbidden` holds puzzle-specific tokens (category values, people, part or action labels, ids) that a generic how-to never needs.
 * Returns the cleaned text, or undefined when it must not be shown.
 */
export function sanitizeHowToPlay(text: unknown, forbidden: readonly string[] = []): string | undefined {
  if (typeof text !== 'string') return undefined;
  if (unsafeChars.test(text.replace(/[\n\r\t]/g, ' '))) return undefined;
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length < 20 || clean.length > HOW_TO_PLAY_MAX) return undefined;
  if (/\d/.test(clean) || link.test(clean) || instructionLike.test(clean)) return undefined;
  const sentences = clean.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (sentences.length > HOW_TO_PLAY_SENTENCES) return undefined;
  for (const token of forbidden) {
    const word = token.trim();
    if (word.length < 2) continue;
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${escape(word)}($|[^\\p{L}\\p{N}])`, 'iu').test(clean)) return undefined;
  }
  return clean;
}
