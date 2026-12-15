import type { PuzzleSpec, RuleNode } from './schema.ts';
import { starterFor } from './starters.ts';

/**
 * Hand-authored long-form machines. Each one adds a new, observable final
 * mechanism to a verified base puzzle. Runtime verification checks their graphs.
 */
function extend(
  mechanic: PuzzleSpec['mechanic'], title: string, goal: string, hint: string,
  redirectFrom: string, action: string, extra: RuleNode[],
): PuzzleSpec {
  const base = starterFor(mechanic,'expert');
  const target = base.nodes.find(node => node.id === redirectFrom)?.moves?.[action];
  if (!target || !base.nodes.some(node => node.id === target && node.solved)) {
    throw new Error(`Puzzle bank extension ${title} has an invalid terminal transition.`);
  }
  return {
    ...base, title, goal, hint,
    nodes: [
      ...base.nodes.map(node => node.id === redirectFrom
        ? {...node,moves:{...node.moves,[action]:extra[0].id}}
        : node),
      ...extra,
    ],
  };
}

const sequence = extend(
  'sequence','The Counterweight Press',
  'Open the gate after the receiver catches and releases both counterweights.',
  'The lamp keeps its charge when the press moves. Look for a recess that changes after each press.',
  'primed','press',
  [
    {id:'balance-shift',signals:{charge:3,receiver:2,cobalt:1},
      moves:{'seat-amber':'balance-ready','seat-cobalt':'wrong-weight'},
      message:'The press released amber, but cobalt stayed. A flat recess is exposed beside it.'},
    {id:'wrong-weight',signals:{charge:3,receiver:2,cobalt:1},
      moves:{'seat-amber':'balance-ready'},
      message:'Cobalt cannot fit the flat recess. The charge has not changed.'},
    {id:'balance-ready',signals:{charge:3,receiver:3,amber:1,cobalt:1},
      moves:{press:'open','seat-cobalt':'balance-shift'},
      message:'Amber fits. The receiver sits level and the press latch is free.'},
  ],
);

const routing = extend(
  'routing','The Relay Exchange',
  'Send the shuttle through the exchange, then bring the inspection record back to the west terminal.',
  'The signal keeps the trip record. Watch which terminal flashes after each delivery.',
  'inspection-route','send',
  [
    {id:'exchange-east',signals:{'east-lever':1,'east-gate':1,signal:3,send:1},
      moves:{'route-west':'exchange-west','route-east':'exchange-bypass'},
      message:'The east terminal stamps the return record. The west gate flashes once.'},
    {id:'exchange-bypass',signals:{'east-lever':1,'east-gate':1,signal:3},
      moves:{'route-west':'exchange-west'},
      message:'The east gate stays open, but the west terminal is still waiting for its record.'},
    {id:'exchange-west',signals:{'west-lever':1,'west-gate':1,signal:3},
      moves:{send:'linked','route-east':'exchange-east'},
      message:'The west gate opens for the recorded shuttle. The east stamp remains on the signal.'},
  ],
);

const hybrid = extend(
  'hybrid','The Reverse Transfer',
  'Record a round trip, then use the inspection terminal to finish the shuttle transfer and open both gates.',
  'Compare the token at each route after the return record appears. An empty receiver changes which gate can release.',
  'inspection-route','send',
  [
    {id:'transfer-caught',signals:{'east-lever':1,'east-gate':1,signal:3,send:1},
      moves:{'route-west':'transfer-west',send:'transfer-stuck'},
      message:'The east terminal holds the token. The west gate flashes, then closes around an empty receiver.'},
    {id:'transfer-stuck',signals:{'east-lever':1,'east-gate':1,signal:3,send:1},
      moves:{'route-west':'transfer-west'},
      message:'Another feed meets the held token. The west receiver is still empty.'},
    {id:'transfer-west',signals:{'west-lever':1,'west-gate':1,signal:2},
      moves:{send:'transfer-loaded','route-east':'transfer-caught'},
      message:'The route switches west and the held token rolls back to the input.'},
    {id:'transfer-loaded',signals:{'west-lever':1,'west-gate':1,signal:3,send:1},
      moves:{'route-east':'transfer-release'},
      message:'The west receiver catches the token. The east terminal now flashes twice.'},
    {id:'transfer-release',signals:{'east-lever':1,'east-gate':1,signal:3,send:1},
      moves:{send:'linked','route-west':'transfer-loaded'},
      message:'The east gate opens while the west receiver keeps its token. The circuit waits for a final transfer.'},
  ],
);

const balance = extend(
  'balance','The Reserve Regulator',
  'Prime both circuits and open the chamber when the pressure settles at level 1.',
  'Testing the seal can switch the active circuit. Compare the gauge after pumping and venting each time.',
  'reserve-settled','seal',
  [
    {id:'reserve-check',signals:{gauge:3,primer:2,vent:1},
      moves:{vent:'reserve-steady',pump:'reserve-overload'},
      message:'The seal test opens a third chamber. The gauge jumps to 3 and the wide vent stays open.'},
    {id:'reserve-overload',signals:{gauge:3,primer:2,vent:1},
      moves:{vent:'reserve-steady'},
      message:'The pump relief valve hisses at the pressure limit. The gauge remains at 3.'},
    {id:'reserve-steady',signals:{gauge:1,primer:2,vent:1},
      moves:{seal:'sealed',pump:'reserve-check'},
      message:'The wide vent returns the gauge to 1. The reserve chamber holds pressure without a hiss.'},
  ],
);

const secondSequence = extend(
  'sequence','The Rebound Press',
  'Release the output gate when the two tokens and the receiver are seated together.',
  'A press can retain charge while changing which token remains in the receiver.',
  'primed','press',
  [
    {id:'rebound',signals:{charge:2,receiver:1,amber:1},
      moves:{'seat-cobalt':'refill','seat-amber':'rebound-wrong'},
      message:'The press keeps amber and ejects cobalt. The lamp falls one level but stays lit.'},
    {id:'rebound-wrong',signals:{charge:2,receiver:1,amber:1},
      moves:{'seat-cobalt':'refill'},
      message:'Another amber token cannot fit the round recess left open by cobalt.'},
    {id:'refill',signals:{charge:3,receiver:2,amber:1,cobalt:1},
      moves:{'seat-cobalt':'locked','seat-amber':'rebound'},
      message:'Cobalt catches in the round recess. The charge lamp returns to level 3.'},
    {id:'locked',signals:{charge:3,receiver:3,amber:1,cobalt:1},
      moves:{press:'open'},
      message:'A second touch locks the cobalt token. Both receiver catches are now level.'},
  ],
);

const secondBalance = extend(
  'balance','The Return Pressure',
  'Open the chamber with both pressure circuits primed and the gauge stable at level 1.',
  'The seal redirects the reserve circuit. Watch the primer when the pressure changes.',
  'reserve-settled','seal',
  [
    {id:'return-circuit',signals:{gauge:2,primer:2,vent:1},
      moves:{pump:'return-high',vent:'return-low'},
      message:'The seal redirects the reserve into the return circuit. The gauge rises to 2.'},
    {id:'return-low',signals:{gauge:0,primer:2,vent:1},
      moves:{pump:'return-circuit'},
      message:'The wide vent releases too much. The primer remains lit, but the gauge falls to 0.'},
    {id:'return-high',signals:{gauge:3,primer:2,vent:1},
      moves:{vent:'return-ready'},
      message:'The pump seats the return valve at 3. A click comes from the wide vent.'},
    {id:'return-ready',signals:{gauge:1,primer:2,vent:1},
      moves:{seal:'sealed',pump:'return-high'},
      message:'Pressure settles at 1. Both priming lights remain on and the return valve is quiet.'},
  ],
);

export const puzzleBank: readonly PuzzleSpec[] = [
  sequence, routing, hybrid, balance, secondSequence, secondBalance,
];
