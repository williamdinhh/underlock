import test from 'node:test';
import assert from 'node:assert/strict';
import { originLabel, gameOrigin, checkedBy } from '../client/origin.ts';
import type { Game, VerifiedCheck } from '../shared/public.ts';

test('the label lists exactly the checks that ran, in a fixed order', () => {
  assert.equal(originLabel({provenance:'ai-designed',verifiedBy:['engine','blind-solver']}),'Designed by AI · checked by code and an AI solver');
  assert.equal(originLabel({provenance:'ai-designed',verifiedBy:['reviewer','blind-solver','second-verifier','engine']}),
    'Designed by AI · checked by code, a second checker, an AI solver and an AI reviewer');
  assert.equal(originLabel({provenance:'ai-designed',verifiedBy:['engine','blind-solver'],repaired:true}),'Designed by AI · checked by code and an AI solver · clues repaired by code');
  assert.equal(originLabel({provenance:'code-generated',verifiedBy:['engine','tool-assisted-solver']}),'Built by code · checked by code and an AI solver using tools');
  assert.equal(originLabel({provenance:'code-generated',verifiedBy:['engine','engine' as VerifiedCheck,'tool-assisted-solver']}),'Built by code · checked by code and an AI solver using tools');
  assert.equal(checkedBy([]),undefined);
});

test('a missing or empty verifiedBy claims no check', () => {
  assert.equal(originLabel({provenance:'ai-designed'}),'Designed by AI');
  assert.equal(originLabel({provenance:'ai-designed',verifiedBy:[]}),'Designed by AI');
  assert.doesNotMatch(originLabel({provenance:'code-generated'})!,/solver|checked/);
  assert.equal(originLabel({}),undefined);
});

test('hand-written puzzles never mention an AI solver unless one ran', () => {
  assert.equal(originLabel({provenance:'workshop-bank',verifiedBy:['engine']}),'From the workshop bank · checked by code');
  assert.equal(originLabel({provenance:'starter',verifiedBy:['engine']}),'Workshop starter · checked by code');
  assert.equal(originLabel({provenance:'practice',verifiedBy:['engine','second-verifier']}),'Practice puzzle (hand-written) · checked by code and a second checker');
  assert.equal(originLabel({provenance:'practice'}),'Practice puzzle (hand-written)');
  for (const provenance of ['workshop-bank','starter','practice'] as const) {
    assert.doesNotMatch(originLabel({provenance,verifiedBy:['engine']})!,/AI/);
  }
});

test('only AI-designed puzzles say designed by AI, and a teaser is not called a machine', () => {
  for (const provenance of ['code-generated','workshop-bank','starter','practice','player-supplied'] as const) {
    assert.doesNotMatch(originLabel({provenance,verifiedBy:['engine','blind-solver']})!,/Designed by AI/);
  }
  assert.equal(originLabel({provenance:'player-supplied',verifiedBy:['blind-solver']}),'Supplied by you · checked by an AI solver');
  assert.doesNotMatch(originLabel({provenance:'code-generated',verifiedBy:['engine','tool-assisted-solver']})!,/blind/i);
});

test('repaired is only reported for AI-designed puzzles', () => {
  assert.doesNotMatch(originLabel({provenance:'code-generated',verifiedBy:['engine'],repaired:true})!,/repaired/);
});

test('the legacy source only marks an untouched starter and verifiedBy is carried through', () => {
  const base = {source:'seed'} as Game;
  assert.equal(originLabel(gameOrigin(base)),'Workshop starter');
  assert.equal(originLabel(gameOrigin({source:'generated'} as Game)),undefined);
  assert.equal(originLabel(gameOrigin({source:'seed',provenance:'ai-designed',verifiedBy:['engine','blind-solver'],repaired:true} as Game)),
    'Designed by AI · checked by code and an AI solver · clues repaired by code');
});
