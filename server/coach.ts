import type {CodeBoard, CodeCoach} from '../shared/challenge.ts';
import type {AgentContext} from './agents.ts';

/** Compare a player's candidate with the public rows, without accessing the answer. */
export async function coachCode(context:AgentContext, board:CodeBoard, guess:string):Promise<CodeCoach> {
  if (!/^(?!.*(.).*\1)\d{5}$/.test(guess) || !board.clues.length) throw new Error('Invalid code or empty board');
  const rows = board.clues.map(clue => ({
    clue,
    actualInPlace:[...guess].filter((digit,index) => digit === clue.digits[index]).length,
    actualPresent:[...guess].filter(digit => clue.digits.includes(digit)).length,
  }));
  if (board.sharedDigits && [...guess].sort().join('') !== board.sharedDigits) {
    return {...rows[0],tipBy:'template',tip:'Start by using exactly the digits from the first lock. Then compare their positions with this clue.'};
  }
  const row = rows.find(({clue,actualInPlace,actualPresent}) =>
    clue.inPlace !== actualInPlace || clue.present !== actualPresent);
  if (!row) return {...rows[0]!,tipBy:'template',tip:'Your guess fits every clue. Check it on the board.'};

  const {clue,actualInPlace,actualPresent} = row;
  const mismatch = actualPresent !== clue.present ? 'how many digits belong in the code' : 'where the matching digits belong';
  const fallback = `Compare ${mismatch} with this clue, then adjust your guess.`;
  try {
    const response = await context.pool.complete(context.transport,{
      role:'coach',messages:[
        {role:'system',content:'Write one short, helpful question for a puzzle player comparing their guess with a clue. Use only the supplied counts. Do not provide digits, numbers, number words, a solution, or any specific positions. Do not claim the guess is correct. Output only the question.'},
        {role:'user',content:JSON.stringify({clue:{inPlace:clue.inPlace,present:clue.present},guess:{inPlace:actualInPlace,present:actualPresent}})},
      ],maxTokens:90,
    },context.budget);
    const tip = response.message.content?.trim();
    if (tip && tip.length <= 160 && /^[A-Za-z ,?'’.-]+\?$/.test(tip) &&
        !/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|first|second|third|fourth|fifth|answer|solution|solved)\b/i.test(tip)) return {...row,tip,tipBy:'ai'};
  } catch { /* The deterministic hint remains available if the model is unavailable. */ }
  return {...row,tipBy:'template',tip:fallback};
}
