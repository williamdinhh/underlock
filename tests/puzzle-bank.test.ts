import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createGame,validateSpec} from '../server/engine.ts';
import {puzzleBank} from '../server/puzzle-bank.ts';
import {profileStarters} from '../server/starters.ts';
import {seeds} from '../server/seeds.ts';
import type {PuzzleSpec} from '../server/schema.ts';

function verify(spec: PuzzleSpec) {
  const result = validateSpec(spec);
  assert(result.ok, result.ok ? '' : result.findings.join(' '));
  return result;
}

function shortestPath(spec: PuzzleSpec): string[] {
  const visited = new Set([spec.initial]);
  const queue = [{node:spec.initial,actions:[] as string[]}];
  for (const item of queue) {
    const node = spec.nodes.find(candidate => candidate.id === item.node)!;
    if (node.solved) return item.actions;
    for (const [action,next] of Object.entries(node.moves ?? {})) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push({node:next,actions:[...item.actions,action]});
      }
    }
  }
  throw new Error('No solution found');
}

test('bank puzzles are distinct expert machines with meaningful mechanisms and recoverable moves', () => {
  const signatures = new Set([...seeds,...profileStarters].map(spec => verify(spec).signature));
  assert.deepEqual(new Set(puzzleBank.map(spec => spec.mechanic)),
    new Set(['sequence','routing','hybrid','balance']));

  for (const spec of puzzleBank) {
    const result = verify(spec);
    assert.equal(spec.difficulty,'expert');
    assert(result.shortestPath >= 10 && result.shortestPath <= 16, spec.title);
    assert.equal(result.strandedStates,0,spec.title);
    assert.equal(signatures.has(result.signature),false,spec.title);
    signatures.add(result.signature);
    assert.equal(result[`${spec.mechanic}Witness`],true,spec.title);

    const game = createGame(spec);
    const solution = shortestPath(spec);
    assert.equal(solution.length,result.shortestPath,spec.title);
    for (const action of solution) game.act(action);
    assert.equal(game.inspect().observation.solved,true,spec.title);
    game.reset();
    assert.equal(game.inspect().observation.solved,false,spec.title);
    for (const action of solution) game.act(action);
    assert.equal(game.inspect().observation.solved,true,spec.title);
  }
});
