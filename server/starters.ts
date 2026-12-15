import type { Difficulty, MechanicPreference } from '../shared/public.ts';
import type { PuzzleSpec, RuleNode } from './schema.ts';
import { switchboard, tokenMachine } from './seeds.ts';

const warmup: PuzzleSpec = {
  ...tokenMachine,
  title: 'The Token Bench', difficulty: 'easy',
  hint: 'Try each token with the receiver empty. Notice which one stays seated.',
  nodes: tokenMachine.nodes.filter(node => ['clear','slipped','seated','loaded','ejected','open'].includes(node.id)).map(node => {
    if (node.id === 'loaded') return {...node, moves:{press:'open'}};
    if (node.id === 'open') return {
      ...node, signals:{...node.signals,amber:1,receiver:2}, message:'The press caught both tokens and the gate opened.',
    };
    return node;
  }),
};

const reversingPress: PuzzleSpec = {
  ...tokenMachine,
  title: 'The Reversing Press', difficulty: 'hard',
  hint: 'At full charge, watch which token the receiver keeps after the press. Look for the empty side.',
  nodes: [
    ...tokenMachine.nodes.map(node => node.id === 'caught' ? {...node,moves:{press:'reversed'}} : node),
    {id:'reversed',signals:{cobalt:1,charge:3,receiver:1},moves:{'seat-amber':'balanced','seat-cobalt':'overfed'},
      message:'A latch clicked. Cobalt moved to one side of the receiver, leaving a matching recess empty.'},
    {id:'overfed',signals:{cobalt:1,charge:3,receiver:1},moves:{'seat-amber':'balanced'},
      message:'The second cobalt token bounced. The empty recess is a different shape.'},
    {id:'balanced',signals:{amber:1,cobalt:1,charge:3,receiver:2},moves:{press:'open'},
      message:'Amber fit the open recess. Both tokens are held level.'},
  ],
};

const precisionPress: PuzzleSpec = {
  ...reversingPress, title:'The Precision Press', difficulty:'expert',
  goal:'Use the tokens to release the gate without losing the charge in the receiver.',
  nodes:[
    ...reversingPress.nodes.map(node => node.id === 'balanced' ? {...node,moves:{press:'latched'}} : node),
    {id:'latched',signals:{amber:1,charge:3,receiver:1},moves:{'seat-cobalt':'primed'},
      message:'The safety latch caught the amber token. The charge held, but cobalt popped loose and left a round socket empty.'},
    {id:'primed',signals:{amber:1,cobalt:1,charge:3,receiver:3},moves:{press:'open'},
      message:'Cobalt seated flush against the locked token. The receiver stopped rattling.'},
  ],
};

const returnLine: PuzzleSpec = {
  ...switchboard,
  title: 'The Return Line', difficulty: 'hard',
  goal: 'Close the circuit by recording a round trip through the terminals.',
  nodes: [
    ...switchboard.nodes.map(node => node.id === 'transfer' ? {...node,moves:{'route-west':'stamped',send:'returning'}} : node),
    {id:'returning',signals:{'east-lever':1,'east-gate':1,signal:2},moves:{'route-west':'homebound'},
      message:'East logged the shuttle, then a return signal flashed west. The circuit is still open.'},
    {id:'homebound',signals:{'west-lever':1,'west-gate':1,signal:2},moves:{send:'linked','route-east':'returning'},
      message:'The west gate is open. The two recorded trips are still lit.'},
  ],
};

const inspectionLine: PuzzleSpec = {
  ...returnLine,title:'The Inspection Line',difficulty:'expert',
  goal:'Close the circuit by completing a round trip and confirming its return at the inspection terminal.',
  hint:'Watch which terminal flashes after the first return trip. The signal remembers the record when you move a lever.',
  nodes:[
    ...returnLine.nodes.map(node => node.id === 'homebound' ? {...node,moves:{...node.moves,send:'inspection'}} : node),
    {id:'inspection',signals:{'west-lever':1,'west-gate':1,signal:3},moves:{'route-east':'inspection-route'},
      message:'West recorded the return and the lamp reached level 3. The east terminal blinked for inspection while the shuttle waited.'},
    {id:'inspection-route',signals:{'east-lever':1,'east-gate':1,signal:3},moves:{send:'linked','route-west':'inspection'},
      message:'The east inspection gate opened. The completed return stayed on the signal.'},
  ],
};

const practiceLine: PuzzleSpec = {
  ...switchboard, title:'The Platform Signal', difficulty:'easy',
  goal:'Send a shuttle to a terminal and light its signal.',
  hint:'A lever lines up the shuttle with one gate. Try sending it after a gate opens.',
  nodes:switchboard.nodes.filter(node => ['yard','west','east','linked'].includes(node.id)).map(node => {
    if (node.id === 'west' || node.id === 'east') return {...node,moves:{...node.moves,send:'linked'}};
    if (node.id === 'linked') return {...node,signals:{signal:3,send:1},message:'The shuttle reached a terminal. The signal lit.'};
    return node;
  }),
};

function tokenRoute(base: PuzzleSpec, title: string): PuzzleSpec {
  return {
    ...base, title, mechanic:'hybrid',
    parts:base.parts.map(part => part.id === 'send' ? {...part,kind:'token',label:'Shuttle token'} : part),
    actions:base.actions.map(action => action.id === 'send' ? {...action,label:'Feed shuttle token'} : action),
  };
}

const hybridByDifficulty = {
  easy:tokenRoute(practiceLine,'The Transfer Platform'),
  medium:tokenRoute(switchboard,'The Shuttle Lock'),
  hard:tokenRoute(returnLine,'The Transfer Line'),
  expert:tokenRoute(inspectionLine,'The Inspection Lock'),
};

const pressureBase = {
  mechanic:'balance', initial:'empty',
  parts:[
    {id:'pump',label:'Pump',kind:'button',color:'#e9b67b',position:[-2.12,0.85]},
    {id:'vent',label:'Vent',kind:'lever',color:'#80b5d5',position:[0,0.85]},
    {id:'seal',label:'Seal',kind:'button',color:'#c6d66c',position:[2.12,0.85]},
    {id:'gauge',label:'Pressure gauge',kind:'light',color:'#ffd680',position:[-2,-0.95]},
    {id:'chamber',label:'Chamber door',kind:'gate',color:'#b0da80',position:[2,-0.95]},
  ],
  actions:[
    {id:'pump',partId:'pump',label:'Pump pressure'},
    {id:'vent',partId:'vent',label:'Release pressure'},
    {id:'seal',partId:'seal',label:'Test the seal'},
  ],
} satisfies Pick<PuzzleSpec,'mechanic'|'initial'|'parts'|'actions'>;

function pressureNode(id: string, gauge: number, moves: RuleNode['moves'], message: string, primers = 0, vent = 0): RuleNode {
  return {id,signals:{gauge,...(primers ? {primer:primers} : {}),...(vent ? {vent} : {})},moves,message};
}

function sealed(target: number, primers = 0): RuleNode {
  return {id:'sealed',signals:{gauge:target,chamber:1,...(primers ? {primer:primers} : {})},solved:true,message:'The reading held steady at the target. The chamber unlatched.'};
}

const pressureWarmup: PuzzleSpec = {
  ...pressureBase,title:'The Pressure Bench',difficulty:'easy',
  goal:'Open the chamber with the pressure gauge steady at level 2.',
  hint:'The pump builds pressure. The vent lets just a little pressure out.',
  nodes:[
    pressureNode('empty',0,{pump:'high'},'The chamber is empty. Try the pump and watch the gauge.'),
    pressureNode('high',3,{vent:'steady'},'The gauge jumped to 3. The chamber refuses to open above 2.'),
    pressureNode('steady',2,{seal:'sealed',pump:'high'},'The vent brought the pressure down to 2. The seal is ready to test.'),
    sealed(2),
  ],
};

const pressureFirstCycle: RuleNode[] = [
  pressureNode('empty',0,{pump:'low'},'The chamber is empty. Try the pump and watch the pressure gauge.'),
  pressureNode('low',1,{pump:'high',vent:'empty'},'Pressure reached 1. The seal is still loose and the priming latch is dark.'),
  pressureNode('high',3,{vent:'warm'},'A click came from the latch as the gauge passed 2. The priming lamp is lit and pressure is too high to test.',1),
  pressureNode('warm',2,{vent:'settled',pump:'high'},'The vent dropped the reading to 2. The priming lamp stayed lit.',1),
];

const pressureChamber: PuzzleSpec = {
  ...pressureBase,title:'The Pressure Chamber',difficulty:'medium',
  goal:'Prime the chamber and open it with the gauge steady at level 1.',
  hint:'Compare the seal before and after reaching peak pressure. The vent doesn’t undo every change.',
  parts:[...pressureBase.parts,{id:'primer',label:'Priming lamp',kind:'light',color:'#f6ca6e',position:[0,-0.95]}],
  nodes:[
    ...pressureFirstCycle,
    pressureNode('settled',1,{seal:'sealed',pump:'high'},'The reading is back at 1, but the priming lamp held this time. Test the seal.',1),
    sealed(1,1),
  ],
};

const pressureRecovery: PuzzleSpec = {
  ...pressureChamber,title:'The Recovery Valve',difficulty:'hard',
  goal:'Open the chamber with the gauge settled at level 1.',
  hint:'Listen to what changes when you first test the seal. See if the same vent action still drops one level at a time.',
  nodes:[
    ...pressureFirstCycle,
    pressureNode('settled',1,{seal:'surge',pump:'high'},'The lamp is lit and the gauge reads 1, but the seal has not passed a test yet.',1),
    pressureNode('surge',3,{vent:'recovered'},'Testing opened a reserve tank. The reading surged to 3 and the vent handle moved to a wider setting.',1,1),
    pressureNode('recovered',1,{seal:'sealed',pump:'surge'},'The wider vent dropped the reading straight to 1. There is no hiss from the reserve tank.',1,1),
    sealed(1,1),
  ],
};

const pressureReversal: PuzzleSpec = {
  ...pressureChamber,title:'The Two-Stage Regulator',difficulty:'expert',
  goal:'Open the chamber when both pressure circuits are primed and the reading is steady at level 1.',
  hint:'After the regulator switches circuits, compare the reading after each pump and vent. It does not react the same way twice.',
  nodes:[
    ...pressureFirstCycle,
    pressureNode('settled',1,{seal:'reserve',pump:'high'},'The reading is 1 and the first latch is primed. Testing the seal should reveal what it needs next.',1),
    pressureNode('reserve',0,{pump:'fast'},'The first circuit passed. The reserve valve switched circuits with a hiss and the gauge dropped to 0.',1),
    pressureNode('fast',2,{pump:'reserve-high',vent:'reserve'},'The pump jumped straight to 2 on the reserve circuit. Only the first priming level is lit.',1),
    pressureNode('reserve-high',3,{vent:'reserve-settled'},'The reserve latch caught at 3. Its lamp reached level 2 and a wider vent opened.',2,1),
    pressureNode('reserve-settled',1,{seal:'sealed',pump:'reserve-high'},'The wider vent returned the reading to 1. Both pressure circuits held.',2,1),
    sealed(1,2),
  ],
};

const balanceByDifficulty = {easy:pressureWarmup,medium:pressureChamber,hard:pressureRecovery,expert:pressureReversal};

export const profileStarters: readonly PuzzleSpec[] = [warmup,reversingPress,precisionPress,practiceLine,returnLine,
  inspectionLine,...Object.values(hybridByDifficulty),...Object.values(balanceByDifficulty)];

export function starterFor(mechanic: MechanicPreference, difficulty: Difficulty): PuzzleSpec {
  if (mechanic === 'hybrid') return hybridByDifficulty[difficulty];
  if (mechanic === 'balance') return balanceByDifficulty[difficulty];
  if (mechanic === 'routing') return {easy:practiceLine,medium:switchboard,hard:returnLine,expert:inspectionLine}[difficulty];
  return {easy:warmup,medium:tokenMachine,hard:reversingPress,expert:precisionPress}[difficulty];
}
