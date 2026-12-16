import {randomInt,randomUUID} from 'node:crypto';
import type {Difficulty, DifficultyDirection, MechanicPreference, Origin, PuzzleProfile, QueueStatus, Snapshot} from '../shared/public.ts';
import type {AssemblyBoard, ChallengeInput, ChallengeResult, ChallengeStep, CodeBoard, CodeCoach, CodeCreation, CodeDeduction, LiarsBoard, LiarsCheck, LiarsStates, LogicBoard, LogicCheck, LogicGrid, StudioDifficulty} from '../shared/challenge.ts';
import type {Mechanic, PuzzleSpec} from './schema.ts';
import {DIFFICULTIES} from './schema.ts';
import {createGame, validateSpec, UnknownActionError} from './engine.ts';
import {seeds} from './seeds.ts';
import {profileStarters, starterFor} from './starters.ts';
import {runCandidate} from './agents.ts';
import {solveChallenge} from './challenge.ts';
import type {AcceptedCandidate, AgentContext, Brief, CandidateResult, CandidateStage} from './agents.ts';
import {ModelBudget, ModelPool} from './model.ts';
import type {ModelRouting, ModelStats, ModelTransport} from './model.ts';
import {createCodeBoard,createLinkedBoard,explainCodeBoard} from './deduction.ts';
import {createAssembly} from './assembly.ts';
import type {Rule as AssemblyRule} from './assembly.ts';
import {buildAssemblyWalkthrough,buildLiarsWalkthrough,buildLogicWalkthrough} from './walkthrough.ts';
import {askTutor} from './tutor.ts';
import {checkInput,classify,TutorGuard,TUTOR_REFUSAL} from './tutor-guard.ts';
import type {TutorSignal} from './tutor-guard.ts';
import type {Walkthrough} from '../shared/walkthrough.ts';
import {createEscape} from './escape.ts';
import {createDrift} from './drift.ts';
import {createTrial} from './trial.ts';
import type {TrialLayout,TrialStation} from './trial.ts';
import {coachCode} from './coach.ts';
import type {RepairSignal} from './repair.ts';
import {createLogic,solveLogic,isSolved,logicHint,logicSignature,publicBoard,validGrid,violatedClues} from './logic.ts';
import type {LogicPuzzle} from './logic.ts';
import {logicBank} from './logic-bank.ts';
import {contradictedSpeakers,createLiars,solveLiars,isLiarsSolved,liarsHint,liarsPublic,liarsSignature,validStates} from './liars.ts';
import type {LiarsPuzzle} from './liars.ts';
import {liarsBank} from './liars-bank.ts';
import {RecentMemory,ShuffleBag} from './variety.ts';
import {fixedOrigin,generatedOrigin,stamp,withGuidance} from './provenance.ts';
import {solveLogicIndependent,solveLiarsIndependent} from './independent.ts';
import type {Making,OriginOptions,Roles} from './provenance.ts';

const BY_VARIETY:readonly [Mechanic, ...Mechanic[]] = ['hybrid','routing','sequence','balance'];
const VARIATIONS: Record<Mechanic, readonly string[]> = {
  sequence:['Prime a control before it can do work','Reverse a familiar order after the machine changes state','Use a repeat action only after observing a new signal'],
  routing:['Visit two destinations in a specific order','Return to a previous destination after a signal changes','Find a destination that becomes reachable only after recording an earlier trip'],
  hybrid:['Route different inputs to different destinations','Change the route after the same input starts behaving differently','Preserve an earlier input while routing a second one'],
  balance:['Build pressure, then bleed it to a target','Raise a reading that falls by a different amount on release','Settle a gauge after an initially useful input overshoots the target'],
};
const TTL_MS = 2 * 60 * 60_000;
const MAX_ROOMS = 96;
const MAX_RECENT_SIGNATURES = 256;
const GENERATION_STAGES:Record<CandidateStage,string> = {
  designing:'Designing a new machine',
  checking:'Checking the rules',
  playtesting:'Blind playtesting',
  revising:'Revising the draft',
};

type FailureKind = 'timeout'|'limited'|'exhausted'|'unavailable'|'rejected'|'internal';
const FAILURES:Record<FailureKind,{stage:string;message:string}> = {
  timeout:{stage:'Generation timed out',message:'A generation attempt ran out of time. Retry when you are ready.'},
  limited:{stage:'Generation limit reached',message:'The model request budget or provider limit was reached. Wait briefly before retrying.'},
  exhausted:{stage:'Local generation allowance exhausted',message:'Restart the local Underlock server to restore its model call allowance.'},
  internal:{stage:'Workshop error',message:'An unexpected workshop error stopped generation. Your current machine is unchanged.'},
  unavailable:{stage:'AI service unavailable',message:'The AI service could not complete the request. Your current machine is unchanged.'},
  rejected:{stage:'No puzzle passed',message:'No new puzzle passed verification and blind playtesting. Your current machine is unchanged.'},
};

function failureKind(result:CandidateResult):FailureKind {
  if (result.status !== 'unavailable') return 'rejected';
  switch (result.diagnostics.at(-1)?.code) {
    case 'timeout': return 'timeout';
    case 'process-limit': return 'exhausted';
    case 'rate-limit':
    case 'busy':
    case 'budget': return 'limited';
    default: return 'unavailable';
  }
}

function verifyStarter(spec: PuzzleSpec) {
  const check = validateSpec(spec);
  if (!check.ok) throw Error('Fixed workshop puzzle failed validation.');
  return check;
}
const LIBRARY = seeds.map(verifyStarter);
const STARTERS = [...LIBRARY,...profileStarters.map(verifyStarter)];
const STARTER_BY_SOURCE = new Map([...seeds,...profileStarters].map((source,index) => [source,STARTERS[index]]));

interface Trend {
  level:number;
  direction: -1|0|1;
  streak:number;
  adjusted:boolean;
}

function trend():Trend {return {level:1,direction:0,streak:0,adjusted:false};}
function mechanicTrends():Record<Mechanic,Trend> {
  return {sequence:trend(),routing:trend(),hybrid:trend(),balance:trend()};
}

function record(state:Trend, outcome:-1|0|1):void {
  if (state.direction === outcome) state.streak++;
  else { state.direction = outcome; state.streak = 1; }
  if (!outcome || state.streak < 2) return;
  state.level = Math.max(0,Math.min(DIFFICULTIES.length - 1,state.level + outcome));
  state.adjusted = true;
  state.streak = 0;
}

function codeFingerprint(board:CodeBoard):string {
  return `code:${JSON.stringify(board.clues.map(({digits,inPlace,present}) => [digits,inPlace,present]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))))}`;
}

/**
 * Hand-written practice riddles are re-solved by both independent engines the first time they are served, so the
 * 'engine' and 'second-verifier' labels on a practice puzzle describe a check that really ran in this process.
 */
const practiceChecked = new WeakSet<object>();
function checkedPractice(puzzle:LogicPuzzle|LiarsPuzzle):boolean {
  if (practiceChecked.has(puzzle)) return true;
  const ok = 'categories' in puzzle
    ? solveLogic(puzzle.categories,puzzle.clues.map(clue => clue.rule),2).length === 1 && solveLogicIndependent(puzzle,2).length === 1
    : solveLiars(puzzle.people,puzzle.statements,2).length === 1 && solveLiarsIndependent(puzzle.people,puzzle.statements,2).length === 1;
  if (ok) practiceChecked.add(puzzle);
  return ok;
}
const practiceOrigin = ():Origin => ({...fixedOrigin('practice'),verifiedBy:['engine','second-verifier']});

const TUTOR_QUESTIONS = 12;
const NO_HINTS = 'No more hints. Open the walkthrough.';
const NO_CHECKS = 'No checks left. Use a hint or open the walkthrough.';
/** Brute-force prevention for logic and liars boards. Enforced here because the client is untrusted. */
function checkPolicy(difficulty:StudioDifficulty):{cap?:number;detail:'full'|'count'|'none'} {
  if (difficulty === 'hard') return {detail:'full'};
  if (difficulty === 'expert') return {cap:12,detail:'count'};
  return {cap:5,detail:'none'};
}

function assemblyFingerprint(board:AssemblyBoard,solution:string[]):string {
  const labels = board.pieces.map(piece => ({label:piece.label,position:solution.indexOf(piece.id)}));
  const escaped = labels.map(({label}) => label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).sort((a,b)=>b.length-a.length);
  const alternatives = `(?:${escaped.join('|')})`;
  // Generated clues have two label positions: the subject and either the
  // second subject before "are" or the final object before the period.
  const pattern = new RegExp(`^${alternatives}(?= and | is )|(?<= and )${alternatives}(?= are )|${alternatives}(?=\\.$)`,'giu');
  const positions = new Map(labels.map(({label,position}) => [label.toLocaleLowerCase(),position]));
  return `assembly:${board.columns}:${JSON.stringify(board.clues.map(clue => clue.replace(pattern,match=>`#${positions.get(match.toLocaleLowerCase())}`).toLocaleLowerCase()).sort())}`;
}

function remember(set:Set<string>,value:string):void {
  set.add(value);
  if (set.size > 64) set.delete(set.values().next().value!);
}

interface Ready {
  token:string;
  spec:PuzzleSpec;
  signature:string;
  shortestPath?:number;
  replay?:boolean;
  briefKey?:string;
  accepted?:{revised:boolean;blindActions:number;shortestPath:number};
  experience?:Snapshot['experience'];
  /** Who really made this puzzle and what checked it. Required: a puzzle cannot be staged without saying so. */
  origin:Origin;
}

interface Generation {
  key:string;
  controller:AbortController;
}

interface LiarsSession {
  id:string;puzzle:LiarsPuzzle;board:LiarsBoard;steps:ChallengeStep[];attempts:number;hints:number;solved:boolean;readyAt:number;walkthrough?:Walkthrough;revealed?:boolean;questions?:number;
}

interface LogicSession {
  id:string;puzzle:LogicPuzzle;board:LogicBoard;steps:ChallengeStep[];attempts:number;hints:number;solved:boolean;readyAt:number;walkthrough?:Walkthrough;revealed?:boolean;questions?:number;
}

interface CodeSession {
  id:string;
  board:CodeBoard;
  answer:string;
  steps:ChallengeStep[];
  deductions:CodeDeduction[];
  attempts:number;
  hints:number;
  solved:boolean;
  standalone?:boolean;
  readyAt?:number;
  next?:{board:CodeBoard;answer:string;replay:ChallengeStep[]};
  unlocked?:CodeBoard & {id:string};
  nextStation?:CodeCreation;
}

interface Room {
  game:ReturnType<typeof createGame>;
  /** Origin of the machine currently on the 3D bench. Shown through Snapshot.game.provenance. */
  origin:Origin;
  spec:PuzzleSpec;
  shortestPath:number;
  difficultyOverride?:Difficulty;
  mechanicPreference:MechanicPreference;
  calibrated:boolean;
  trends:Record<Mechanic,Trend>;
  globalTrend:Trend;
  recent:Mechanic[];
  frequencies:Record<Mechanic,number>;
  actions:number;
  firstMoveAt?:number;
  hints:number;
  resets:number;
  recorded:boolean;
  seen:Set<string>;
  seenBoards:Set<string>;
  token?:Ready;
  job?:Generation;
  queue:QueueStatus;
  lastSeen:number;
  starts:number[];
  mutationWindow:{startsAt:number;count:number};
  everGenerated:boolean;
  bankOpened:number;
  bankSeen:Set<string>;
  prefetched?:Ready;
  challengeReady?:Ready;
  challengeJob?:AbortController;
  challengeStartedAt?:number;
  tutor?:{busy:boolean;lastAt?:number};
  codeBoard?:CodeSession;
  logic?:LogicSession;
  liars?:LiarsSession;
  liarsIndex?:number;
  logicIndex?:number;
  lastCodeBoard?:CodeSession;
  assembly?:{
    board:AssemblyBoard;solution:string[];steps:ChallengeStep[];attempts:number;hints:number;solved:boolean;
    /** Private: the clue rules, kept only so the walkthrough can be rebuilt at reveal time. */
    rules?:AssemblyRule[];walkthrough?:Walkthrough;revealed?:boolean;questions?:number;
    standalone?:boolean;
    readyAt?:number;
    finalStation?:{spec:PuzzleSpec;actions:number;origin:Origin};unlocked?:string;
    nextStation?:CodeCreation;
  };
  experience?:Snapshot['experience'];
  previousFormat?:{kind:'logic'|'liars'|'code'|'machine'|'assembly'|'linked'|'escape'|'trial'|'drift'|'switchback'|'echo';streak:number};
  trial?:{pending:TrialStation[];total:number;current?:string};
  trialLayout?:TrialLayout;
  background?:{status:'generating'|'unavailable';stage:string};
}

export type Command =
  | {type:'action';actionId:string}
  | {type:'reset'|'hint'|'prepare'|'retry'}
  | {type:'open';readyToken:string}
  | {type:'difficulty';direction:DifficultyDirection}
  | {type:'calibrate';profile:PuzzleProfile}
  | {type:'mechanic';mechanic:MechanicPreference};

export class ApiFailure extends Error {
  readonly status:number;
  readonly retryAfter?:number;
  constructor(status:number, message:string, retryAfter?:number) {super(message); this.status = status; if (retryAfter !== undefined) this.retryAfter = retryAfter;}
}

interface WorkshopOptions {
  transport?:ModelTransport;
  routing?:ModelRouting;
  pool?:ModelPool;
  libraryMessage?:string;
  batchSize?:number;
  jobTimeoutMs?:number;
  now?:()=>number;
  onUsage?:(stats:ModelStats)=>void;
  onDiagnostic?:(code:'internal'|TutorSignal|RepairSignal)=>void;
  puzzleBank?:readonly PuzzleSpec[];
  automaticGeneration?:boolean;
}

export class Workshop {
  readonly #rooms = new Map<string,Room>();
  readonly #recentSignatures = new Set(STARTERS.map(({signature}) => signature));
  /** Per-room memory of recent titles and values, and the shuffle bags for offline practice riddles. */
  readonly #roomRecent = new WeakMap<Room,RecentMemory>();
  readonly #bags = new WeakMap<Room,{logic?:ShuffleBag;liars?:ShuffleBag}>();
  readonly #options:WorkshopOptions;
  readonly #pool:ModelPool;
  readonly #tutorGuard:TutorGuard;
  readonly #bank:ReturnType<typeof verifyStarter>[];

  constructor(options:WorkshopOptions = {}) {
    this.#options = options;
    this.#pool = options.pool ?? new ModelPool();
    this.#tutorGuard = new TutorGuard({now:() => this.#time(),onSignal:signal => options.onDiagnostic?.(signal)});
    this.#bank = (options.puzzleBank ?? []).map(verifyStarter);
    for (const puzzle of this.#bank) this.#recentSignatures.add(puzzle.signature);
  }

  #recent(room:Room):RecentMemory {
    let memory = this.#roomRecent.get(room);
    if (!memory) {memory = new RecentMemory(40);this.#roomRecent.set(room,memory);}
    return memory;
  }

  #brief(room:Room):Brief {
    const favorite = room.mechanicPreference;
    const recent = room.recent.slice(-2);
    const vary = favorite === 'mix' || (recent.length === 2 && recent.every(mechanic => mechanic === favorite));
    const options = BY_VARIETY.filter(mechanic => mechanic !== favorite);
    const mechanic = vary
      ? options.reduce((leastUsed,candidate) => room.frequencies[candidate] < room.frequencies[leastUsed] ? candidate : leastUsed)
      : favorite;
    const own = room.trends[mechanic];
    return {
      mechanic,difficulty:room.difficultyOverride ?? DIFFICULTIES[own.adjusted ? own.level : room.globalTrend.level],
      theme:VARIATIONS[mechanic][room.frequencies[mechanic] % VARIATIONS[mechanic].length],
      recentMechanics:room.recent.slice(-4),
    };
  }

  #briefKey(brief:Brief):string {
    return JSON.stringify([brief.mechanic,brief.difficulty,brief.theme,brief.recentMechanics]);
  }

  #time():number {return this.#options.now?.() ?? Date.now();}

  #studioDifficulty(room:Room):'hard'|'expert'|'master' {
    return room.globalTrend.level >= 3 ? 'master' : room.globalTrend.level >= 2 ? 'expert' : 'hard';
  }

  #drop(id:string, room:Room):void {
    room.job?.controller.abort();
    room.challengeJob?.abort();
    this.#rooms.delete(id);
  }

  #prune():void {
    const cutoff = this.#time() - TTL_MS;
    for (const [id,room] of this.#rooms) if (room.lastSeen <= cutoff) this.#drop(id,room);
  }

  session(existing?:string):{id:string;snapshot:Snapshot} {
    this.#prune();
    const matching = existing && this.#rooms.get(existing);
    if (matching && existing) {
      matching.lastSeen = this.#time();
      return {id:existing,snapshot:this.#snapshot(matching)};
    }
    if (this.#rooms.size >= MAX_ROOMS) throw new ApiFailure(503,'The workshop is full. Try again shortly.');
    const id = randomUUID();
    const initial = LIBRARY[0];
    const room:Room = {
      game:createGame(initial.spec,{id:randomUUID(),source:'seed'}),
      origin:fixedOrigin('starter'),
      spec:initial.spec,
      shortestPath:initial.shortestPath,
      mechanicPreference:'mix',
      calibrated:false,
      trends:mechanicTrends(),
      globalTrend:trend(),
      recent:[initial.spec.mechanic],
      frequencies:{sequence:0,routing:0,hybrid:0,balance:0},
      actions:0,hints:0,resets:0,recorded:false,
      seen:new Set(STARTERS.map(({signature}) => signature)),
      seenBoards:new Set(),
      queue:{status:'idle',stage:'Idle',message:'Ask the workshop to design a new puzzle.'},
      lastSeen:this.#time(),starts:[],mutationWindow:{startsAt:this.#time(),count:0},everGenerated:false,
      bankOpened:0,bankSeen:new Set(),
    };
    room.frequencies[initial.spec.mechanic]++;
    this.#rooms.set(id,room);
    if (this.#bank.length) this.#bankNext(room);
    else if (!this.#options.transport) this.#libraryNext(room);
    return {id,snapshot:this.#snapshot(room)};
  }

  #room(id:string|undefined):Room {
    this.#prune();
    const room = id && this.#rooms.get(id);
    if (!room) throw new ApiFailure(401,'Open a workshop session first.');
    room.lastSeen = this.#time();
    return room;
  }

  view(id:string|undefined):Snapshot {return this.#snapshot(this.#room(id));}

  async challenge(id:string|undefined,input:ChallengeInput,disconnect:AbortSignal):Promise<ChallengeResult> {
    return this.#withChallenge(id,disconnect,input.mode === 'teaser' ? 6 : 30,async (context,room) => {
      room.challengeReady = undefined;
      const {result,accepted,howToPlay} = await solveChallenge(context,input,{
        brief:this.#brief(room),
        routing:this.#options.routing,
        excludedSignatures:new Set([...this.#recentSignatures,...room.seen]),
      });
      const roles = context.budget.roles;
      const calls = context.budget.stats.calls;
      if (accepted && result.status === 'verified' && !context.budget.signal.aborted) {
        const made = withGuidance(generatedOrigin(input.mode === 'idea' ? 'player-idea' : 'player-machine',roles),howToPlay);
        return {...result,readyToken:this.#stageChallenge(room,accepted,result.steps.length,undefined,made),...stamp(made)};
      }
      // A teaser has no puzzle to open: the answer is the player's own and the solver either matched it or did not.
      if (input.mode === 'teaser' && result.status !== 'unsolved') {
        return {...result,...stamp({...generatedOrigin('player-teaser',roles,{engine:false}),verifiedBy:result.status === 'verified' ? ['blind-solver'] : []})};
      }
      return {...result,modelCalls:calls};
    },input.mode === 'idea');
  }

  async createCode(id:string|undefined,disconnect:AbortSignal,surprise:boolean,requestedDifficulty:StudioDifficulty|'adaptive'='expert',
    format:'logic'|'liars'|'code'|'assembly'|'linked'|'escape'|'drift'='code',nextGenerated=false):Promise<CodeCreation> {
    let spent:()=>number = () => 0;
    const created = await this.#withChallenge<CodeCreation>(id,disconnect,30,async (context,room) => {
      spent = () => context.budget.stats.calls;
      const origin = (making:Making,options?:OriginOptions,roles?:Roles) => generatedOrigin(making,roles ?? context.budget.roles,options);
      const difficulty = requestedDifficulty === 'adaptive' ? this.#studioDifficulty(room) : requestedDifficulty;
      const excluded = new Set([...this.#recentSignatures,...room.seen]);
      const previous = room.previousFormat ?? (nextGenerated ? {kind:'machine' as const,streak:1} : undefined);
      const publish = (kind:NonNullable<Room['previousFormat']>['kind']) => {
        room.previousFormat = {kind,streak:previous?.kind === kind ? previous.streak + 1 : 1};
      };
      const trial = surprise && difficulty === 'impossible';
      if (trial) {
        const layouts = (['linked','assembly-first','code-first'] as const).filter(layout=>layout !== room.trialLayout);
        const layout = layouts[randomInt(layouts.length)];
        const generated = await createTrial(context,layout,excluded);
        if (!generated.stations || context.budget.signal.aborted) return {status:'unsolved',summary:generated.summary,steps:[]};
        const fingerprints = generated.stations.flatMap(station => station.kind === 'code' ? [codeFingerprint(station.board)] :
          station.kind === 'assembly' ? [assemblyFingerprint(station.board,station.solution)] : []);
        if (new Set(fingerprints).size !== fingerprints.length || fingerprints.some(key=>room.seenBoards.has(key))) {
          return {status:'unsolved',summary:'This route repeated a recent puzzle. Try generating another.',steps:[]};
        }
        fingerprints.forEach(key=>remember(room.seenBoards,key));
        room.trialLayout = layout;
        room.trial = {pending:generated.stations,total:generated.stations.length};
        publish('trial');
        return this.#nextTrialStation(room);
      }
      const movement = ['drift','switchback','echo'] as const;
      const variants = difficulty === 'impossible' ? ['linked'] as const : difficulty === 'master' ? ['linked','escape','logic','liars'] as const :
        difficulty === 'hard' ? ['logic','logic','liars','machine','assembly','movement'] as const : ['logic','logic','liars','code','machine','assembly','movement'] as const;
      const previousFamily = movement.find(kind=>kind === previous?.kind) ? 'movement' : previous?.kind;
      const formats = variants.filter(kind=>kind !== previousFamily ||
        (kind !== 'movement' && !nextGenerated && (previous?.streak ?? 0) < 2));
      const movementFormats = movement.filter(kind=>kind !== previous?.kind);
      const family = surprise ? formats[randomInt(formats.length)] : format;
      const kind = family === 'movement' || family === 'drift' ?
        movementFormats[randomInt(movementFormats.length)] : family;
      if (kind === 'drift' || kind === 'switchback' || kind === 'echo') {
        const generated = await createDrift(context,difficulty,room.seenBoards,kind === 'drift' ? 'glide' : kind);
        if (!generated.board || !generated.signature || context.budget.signal.aborted) {
          return {status:'unsolved',steps:[],summary:generated.summary};
        }
        remember(room.seenBoards,generated.signature);
        room.trial = undefined;
        publish(kind);
        return {status:'verified',drift:generated.board,steps:[],summary:generated.summary,...stamp(origin('drawn'))};
      }
      if (kind === 'logic') {
        let repaired = false, reviewed = false;
        const repair = this.#repairOptions();
        const generated = await createLogic(context,difficulty,{solver:this.#options.routing?.playtestTransport,excluded:new Set([...excluded,...room.seenBoards]),recent:this.#recent(room),...repair,
          onSignal:code => {repair.onSignal(code);if (code === 'repaired') repaired = true;if (code === 'reviewed') reviewed = true;}});
        if (!generated.puzzle || !generated.board || context.budget.signal.aborted) return {status:'unsolved',steps:[],summary:generated.summary};
        const signature = logicSignature(generated.puzzle);
        if (room.seenBoards.has(signature)) return {status:'unsolved',steps:[],summary:'This riddle repeated a recent puzzle. Try generating another.'};
        remember(room.seenBoards,signature);
        publish('logic');
        return {...this.#openLogic(room,generated.puzzle,generated.board,generated.steps,generated.summary,'generated',generated.walkthrough),
          ...stamp(origin('designed',{secondVerifier:true,reviewed})),...(repaired ? {repaired:true} : {})};
      }
      if (kind === 'liars') {
        let repaired = false, reviewed = false;
        const repair = this.#repairOptions();
        const generated = await createLiars(context,difficulty,{solver:this.#options.routing?.playtestTransport,excluded:new Set([...excluded,...room.seenBoards]),recent:this.#recent(room),...repair,
          onSignal:code => {repair.onSignal(code);if (code === 'repaired') repaired = true;if (code === 'reviewed') reviewed = true;}});
        if (!generated.puzzle || !generated.board || context.budget.signal.aborted) return {status:'unsolved',steps:[],summary:generated.summary};
        const signature = liarsSignature(generated.puzzle);
        if (room.seenBoards.has(signature)) return {status:'unsolved',steps:[],summary:'This riddle repeated a recent puzzle. Try generating another.'};
        remember(room.seenBoards,signature);
        publish('liars');
        return {...this.#openLiars(room,generated.puzzle,generated.board,generated.steps,generated.summary,'generated',generated.walkthrough),
          ...stamp(origin('designed',{secondVerifier:true,reviewed})),...(repaired ? {repaired:true} : {})};
      }
      if (kind === 'assembly' || kind === 'escape') {
        let generated:Awaited<ReturnType<typeof createEscape>> =
          kind === 'escape' ? await createEscape(context,excluded) : await createAssembly(context,difficulty);
        if (nextGenerated && kind === 'assembly' && !context.budget.signal.aborted &&
            (!generated.board || !generated.solution || room.seenBoards.has(assemblyFingerprint(generated.board,generated.solution)))) {
          generated = await createAssembly(context,difficulty);
        }
        const {board,solution,steps,summary,machine,machineSteps,rules,assemblyRoles,machineRoles} = generated;
        if (!board || !solution || context.budget.signal.aborted) return {status:'unsolved',steps:[],summary};
        const fingerprint = assemblyFingerprint(board,solution);
        if (room.seenBoards.has(fingerprint)) return {status:'unsolved',steps:[],summary:'This assembly repeated a recent puzzle. Try generating another.'};
        remember(room.seenBoards,fingerprint);
        const ready = {...board,id:randomUUID(),...(machine ? {experience:'escape' as const} : {})};
        room.trial = undefined;
        room.assembly = {board:ready,solution,steps,rules,attempts:0,hints:0,solved:false,standalone:!machine,readyAt:this.#time(),
          ...(machine ? {finalStation:{spec:machine,actions:machineSteps?.length ?? 0,origin:origin('drawn',undefined,machineRoles)}} : {})};
        publish(kind);
        return {status:'verified',summary,steps:[],assembly:ready,...stamp(origin('drawn',undefined,kind === 'escape' ? assemblyRoles : undefined))};
      }
      if (kind === 'machine') {
        const {result,accepted,howToPlay} = await solveChallenge(context,{
          mode:'idea',prompt:'Invent a new physical mechanism in a distinct setting. Change how the controls work as the puzzle progresses, and make that change observable.',
        },{
          brief:{...this.#brief(room),difficulty:difficulty === 'hard' ? 'hard' : 'expert'},
          routing:this.#options.routing,
          excludedSignatures:excluded,
        });
        if (accepted && result.status === 'verified' && !context.budget.signal.aborted) {
          room.trial = undefined;
          const made = withGuidance(origin('designed'),howToPlay);
          return {...result,status:'verified',readyToken:this.#stageChallenge(room,accepted,result.steps.length,undefined,made),...stamp(made)};
        }
        return {status:'unsolved',steps:[],summary:result.summary};
      }
      const generated:Awaited<ReturnType<typeof createLinkedBoard>> =
        kind === 'linked' ? await createLinkedBoard(context) : await createCodeBoard(context);
      const {result,answer,replay,second:next} = generated;
      if (result.status !== 'verified' || !result.board || !answer || context.budget.signal.aborted) {
        return {status:'unsolved',steps:[],summary:result.summary};
      }
      const fingerprints = [codeFingerprint(result.board),...(next ? [codeFingerprint(next.board)] : [])];
      if (new Set(fingerprints).size !== fingerprints.length || fingerprints.some(key=>room.seenBoards.has(key))) {
        return {status:'unsolved',steps:[],summary:'This code board repeated a recent puzzle. Try generating another.'};
      }
      fingerprints.forEach(key=>remember(room.seenBoards,key));
      const boardId = randomUUID();
      const board = {...result.board,id:boardId,...(next ? {stage:1 as const,difficulty:'master' as const} : {})};
      room.trial = undefined;
      room.lastCodeBoard = undefined;
      room.codeBoard = {id:boardId,board,answer,steps:replay ?? [],deductions:explainCodeBoard(board),attempts:0,hints:0,solved:false,next,standalone:!next,readyAt:this.#time()};
      publish(kind);
      return {...result,board,steps:[],summary:next ? 'Both locks have one solution, and an AI solver cracked each one using the clue filter tool.' : result.summary,...stamp(origin('drawn'))};
    },true);
    return created.modelCalls === undefined ? {...created,modelCalls:spent()} : created;
  }

  readyBankPuzzle(id:string|undefined,requestedDifficulty:StudioDifficulty|'adaptive'):CodeCreation {
    const room = this.#room(id);
    if (room.challengeJob) throw new ApiFailure(409,'An agent is already trying a challenge.');
    const difficulty = requestedDifficulty === 'adaptive' ? this.#studioDifficulty(room) : requestedDifficulty;
    const banked = this.#selectBank(room,difficulty === 'hard' ? 'hard' : 'expert');
    const candidate = banked ?? LIBRARY.find(puzzle=>puzzle.spec !== room.spec)!;
    const token = randomUUID();
    // Honest even when the bank is empty: the two library machines are hand-written starters, not bank puzzles.
    const origin = fixedOrigin(banked ? 'workshop-bank' : 'starter');
    room.challengeReady = {token,spec:candidate.spec,signature:candidate.signature,shortestPath:candidate.shortestPath,origin};
    return {status:'verified',source:'bank',readyToken:token,summary:banked ? 'A checked puzzle from the workshop bank is ready.' : 'A checked hand-written starter machine is ready.',steps:[],...stamp(origin)};
  }

  #nextTrialStation(room:Room):CodeCreation {
    const route = room.trial!;
    const trial = {stage:route.total-route.pending.length+1,total:route.total};
    const station = route.pending.shift()!;
    const made = generatedOrigin('drawn',station.roles);
    const common = {status:'verified' as const,summary:'Code drew this station and an AI solver checked it.',steps:[],trial,...stamp(made)};
    if (station.kind === 'machine') {
      route.current = undefined;
      return {...common,readyToken:this.#stageChallenge(room,station.spec,station.actions,'trial',made)};
    }
    const id = randomUUID();
    route.current = id;
    if (station.kind === 'assembly') {
      const board = {...station.board,id};
      room.assembly = {board,solution:station.solution,steps:station.steps,rules:station.rules,attempts:0,hints:0,solved:false};
      return {...common,assembly:board};
    }
    const board = {...station.board,id};
    room.lastCodeBoard = room.codeBoard;
    room.codeBoard = {id,board,answer:station.answer,steps:station.steps,deductions:explainCodeBoard(board),attempts:0,hints:0,solved:false};
    return {...common,board};
  }

  #activeCode(id:string|undefined,boardId:string) {
    const room = this.#room(id);
    const board = [room.codeBoard,room.lastCodeBoard].find(item => item?.id === boardId);
    if (!board) throw new ApiFailure(404,'That code board is no longer active.');
    return board;
  }

  guessCode(id:string|undefined,boardId:string,guess:string):{matched:boolean;remaining:number;next?:CodeBoard & {id:string};nextStation?:CodeCreation} {
    const room = this.#room(id);
    const board = this.#activeCode(id,boardId);
    if (board.attempts >= 8 && !board.solved) throw new ApiFailure(429,'This board has used all eight guesses. You can reveal the replay.');
    if (!board.solved) {
      board.attempts++;
      board.solved = guess === board.answer;
      if (board.solved && board.standalone && room.codeBoard === board) {
        this.#recordBoardPerformance(room,board.attempts,board.hints,board.readyAt,180_000);
      }
    }
    if (board.solved && board.next && !board.unlocked) {
      const {board:details,answer,replay} = board.next;
      const next = {...details,id:randomUUID(),stage:2 as const,difficulty:'master' as const,sharedDigits:[...board.answer].sort().join('')};
      board.unlocked = next;
      room.lastCodeBoard = board;
      room.codeBoard = {id:next.id,board:next,answer,steps:replay,deductions:explainCodeBoard(next),attempts:0,hints:0,solved:false};
    }
    if (board.solved && room.trial?.current === boardId) board.nextStation = this.#nextTrialStation(room);
    return {matched:board.solved,remaining:8-board.attempts,...(board.unlocked ? {next:board.unlocked} : {}),
      ...(board.nextStation ? {nextStation:board.nextStation} : {})};
  }

  async coachGuess(id:string|undefined,boardId:string,guess:string,disconnect:AbortSignal):Promise<CodeCoach> {
    const board = this.#activeCode(id,boardId);
    if (!board.hints) throw new ApiFailure(409,'Use a hint before asking the clue coach.');
    return this.#withChallenge(id,disconnect,1,(context)=>coachCode(context,board.board,guess));
  }

  hintCode(id:string|undefined,boardId:string):{step:CodeDeduction;used:number} {
    const board = this.#activeCode(id,boardId);
    board.hints = Math.min(board.hints + 1,3,board.deductions.length);
    return {step:board.deductions[board.hints-1],used:board.hints};
  }

  revealCode(id:string|undefined,boardId:string):{steps:ChallengeStep[];deductions:CodeDeduction[]} {
    const board = this.#activeCode(id,boardId);
    if (!board.hints && !board.solved) throw new ApiFailure(409,'Try a hint before opening the walkthrough.');
    return {steps:board.steps,deductions:board.deductions};
  }

  #activeAssembly(id:string|undefined,boardId:string) {
    const game = this.#room(id).assembly;
    if (!game || game.board.id !== boardId) throw new ApiFailure(404,'That assembly board is no longer active.');
    return game;
  }

  guessAssembly(id:string|undefined,boardId:string,order:string[]):{matched:boolean;remaining:number;readyToken?:string;nextStation?:CodeCreation} {
    const room = this.#room(id);
    const game = this.#activeAssembly(id,boardId);
    if (order.length !== game.board.pieces.length || new Set(order).size !== order.length ||
        !game.board.pieces.every(piece => order.includes(piece.id))) {
      throw new ApiFailure(400,'Place every tile once before checking.');
    }
    if (game.attempts >= 8 && !game.solved) throw new ApiFailure(429,'This board has used all eight guesses. Try a hint or reveal the walkthrough.');
    if (!game.solved) {
      game.attempts++;
      game.solved = game.solution.every((piece,index) => order[index] === piece);
      if (game.solved && game.standalone) {
        this.#recordBoardPerformance(room,game.attempts,game.hints,game.readyAt,game.board.difficulty === 'hard' ? 120_000 : 180_000);
      }
    }
    if (game.solved && game.finalStation && !game.unlocked) {
      game.unlocked = this.#stageChallenge(room,game.finalStation.spec,game.finalStation.actions,'escape',game.finalStation.origin);
    }
    if (game.solved && room.trial?.current === boardId) game.nextStation = this.#nextTrialStation(room);
    return {matched:game.solved,remaining:8-game.attempts,...(game.unlocked ? {readyToken:game.unlocked} : {}),
      ...(game.nextStation ? {nextStation:game.nextStation} : {})};
  }

  hintAssembly(id:string|undefined,boardId:string,slots?: (string|null)[]):{text:string;used:number} {
    const game = this.#activeAssembly(id,boardId);
    if (slots && (slots.length !== game.solution.length || slots.some(slot=>slot !== null && !game.board.pieces.some(piece=>piece.id === slot)) || new Set(slots.filter(slot=>slot !== null)).size !== slots.filter(slot=>slot !== null).length)) {
      throw new ApiFailure(400,'Provide valid, distinct pieces in the positions.');
    }
    if (game.hints >= 3) throw new ApiFailure(429,NO_HINTS);
    game.hints = Math.min(game.hints + 1,3,game.board.clues.length);
    if (!slots) return {text:game.board.clues[game.hints - 1],used:game.hints};
    const contradiction = game.board.clues.map(clue=>{
      const match = /^(.*?) is in a row above (.*?)\.$/.exec(clue);
      if (!match) return undefined;
      const above = game.board.pieces.find(piece=>piece.label === match[1]);
      const below = game.board.pieces.find(piece=>piece.label === match[2]);
      if (!above || !below) return undefined;
      const upper = slots.indexOf(above.id), lower = slots.indexOf(below.id);
      const lastRow = game.board.pieces.length / game.board.columns - 1;
      if (lower >= 0 && Math.floor(lower / game.board.columns) === 0) return {clue,piece:below,direction:'down'};
      if (upper >= 0 && Math.floor(upper / game.board.columns) === lastRow) return {clue,piece:above,direction:'up'};
      if (upper >= 0 && lower >= 0 && Math.floor(upper / game.board.columns) >= Math.floor(lower / game.board.columns)) {
        return game.solution[lower] !== below.id ? {clue,piece:below,direction:'down'} : {clue,piece:above,direction:'up'};
      }
      return undefined;
    }).find(Boolean);
    const wrong = slots.findIndex((piece,index)=>piece !== null && piece !== game.solution[index]);
    const target = wrong >= 0 ? slots[wrong]! : game.solution.find(piece=>!slots.includes(piece));
    const piece = contradiction?.piece ?? game.board.pieces.find(item=>item.id === target);
    if (!piece) return {text:'All pieces are in place. Check the arrangement.',used:game.hints};
    const clue = contradiction?.clue ?? game.board.clues.find(item=>item.includes(piece.label));
    const position = game.solution.indexOf(piece.id);
    const text = game.hints === 3 ? `Place ${piece.label} in position ${position + 1}.` :
      game.hints === 2 ? `Try ${piece.label} in row ${Math.floor(position / game.board.columns) + 1}. ${clue ?? 'Check which column fits the clues.'}` :
      `${contradiction ? `Try moving ${piece.label} ${contradiction.direction} a row.` : wrong >= 0 ? `${piece.label} needs another position.` : `Consider where ${piece.label} can fit.`} ${clue ?? 'Compare it with the clues.'}`;
    return {text,used:game.hints};
  }

  revealAssembly(id:string|undefined,boardId:string):{steps:ChallengeStep[];walkthrough?:Walkthrough} {
    const game = this.#activeAssembly(id,boardId);
    if (!game.hints && !game.solved && game.attempts < 8) throw new ApiFailure(409,'Try a hint before opening the walkthrough.');
    if (!game.walkthrough && game.rules?.length) game.walkthrough = buildAssemblyWalkthrough(game.board,game.solution,game.rules);
    game.revealed = true;
    return {steps:game.steps,...(game.walkthrough ? {walkthrough:game.walkthrough} : {})};
  }

  #openLogic(room:Room,puzzle:LogicPuzzle,board:LogicBoard,steps:ChallengeStep[],summary:string,source:'generated'|'bank',walkthrough?:Walkthrough):CodeCreation {
    const id = randomUUID();
    const ready = {...board,id};
    room.trial = undefined;
    room.logic = {id,puzzle,board:ready,steps,attempts:0,hints:0,solved:false,readyAt:this.#time(),...(walkthrough ? {walkthrough} : {})};
    return {status:'verified',summary,steps:[],logic:ready,...(source === 'bank' ? {source:'bank' as const} : {})};
  }

  /** Offline practice riddle from the handcrafted bank (no model call). */
  practiceLogic(id:string|undefined):CodeCreation {
    const room = this.#room(id);
    if (room.challengeJob) throw new ApiFailure(409,'An agent is already trying a challenge.');
    const bags = this.#bags.get(room) ?? {};
    this.#bags.set(room,bags);
    const bag = bags.logic ??= new ShuffleBag(logicBank.length,process.env.UNDERLOCK_FIXED_PRACTICE === '1');
    let entry = logicBank[bag.next()]!;
    for (let tries = 0;!checkedPractice(entry.puzzle) && tries < logicBank.length;tries++) entry = logicBank[bag.next()]!;
    if (!checkedPractice(entry.puzzle)) throw new ApiFailure(503,'No practice riddle passed its checks.');
    return {...this.#openLogic(room,entry.puzzle,publicBoard(entry.puzzle,entry.difficulty),[],'A hand-written practice riddle from the workshop bank. No AI wrote it.','bank'),...stamp(practiceOrigin())};
  }

  #activeLogic(id:string|undefined,boardId:string):LogicSession {
    const game = this.#room(id).logic;
    if (!game || game.id !== boardId) throw new ApiFailure(404,'That riddle is no longer active.');
    return game;
  }

  guessLogic(id:string|undefined,boardId:string,grid:unknown):LogicCheck {
    const room = this.#room(id);
    const game = this.#activeLogic(id,boardId);
    if (!validGrid(game.puzzle,grid,false)) throw new ApiFailure(400,'Use each value at most once per row.');
    const g:LogicGrid = grid;
    const policy = checkPolicy(game.board.difficulty);
    if (!game.solved && policy.cap !== undefined && game.attempts >= policy.cap) throw new ApiFailure(429,NO_CHECKS);
    if (!game.solved) {
      game.attempts++;
      if (g.every(row => row.every(value => value >= 0)) && isSolved(game.puzzle,g)) {
        game.solved = true;
        this.#recordBoardPerformance(room,game.attempts,game.hints,game.readyAt,game.board.difficulty === 'hard' ? 240_000 : 360_000);
      }
    }
    const violated = game.solved ? [] : violatedClues(game.puzzle,g);
    const left = policy.cap === undefined ? {} : {checksLeft:Math.max(0,policy.cap - game.attempts)};
    if (policy.detail === 'full') return {matched:game.solved,violated,attempts:game.attempts};
    return {matched:game.solved,...(policy.detail === 'count' ? {brokenCount:violated.length} : {}),attempts:game.attempts,...left};
  }

  hintLogic(id:string|undefined,boardId:string,grid?:unknown):{text:string;used:number} {
    const game = this.#activeLogic(id,boardId);
    if (grid !== undefined && !validGrid(game.puzzle,grid,false)) throw new ApiFailure(400,'Use each value at most once per row.');
    if (game.hints >= 3) throw new ApiFailure(429,NO_HINTS);
    game.hints = Math.min(game.hints + 1,3);
    return {text:logicHint(game.puzzle,grid as LogicGrid|undefined,game.hints,game.board.difficulty),used:game.hints};
  }

  revealLogic(id:string|undefined,boardId:string):{steps:ChallengeStep[];grid:LogicGrid;walkthrough:Walkthrough} {
    const game = this.#activeLogic(id,boardId);
    const cap = checkPolicy(game.board.difficulty).cap;
    if (!game.hints && !game.solved && !(cap !== undefined && game.attempts >= cap)) throw new ApiFailure(409,'Try a hint before opening the walkthrough.');
    game.walkthrough ??= buildLogicWalkthrough(game.puzzle,game.board.difficulty);
    game.revealed = true;
    return {steps:game.steps,grid:game.puzzle.solution,walkthrough:game.walkthrough};
  }

  #openLiars(room:Room,puzzle:LiarsPuzzle,board:LiarsBoard,steps:ChallengeStep[],summary:string,source:'generated'|'bank',walkthrough?:Walkthrough):CodeCreation {
    const id = randomUUID();
    const ready = {...board,id};
    room.trial = undefined;
    room.liars = {id,puzzle,board:ready,steps,attempts:0,hints:0,solved:false,readyAt:this.#time(),...(walkthrough ? {walkthrough} : {})};
    return {status:'verified',summary,steps:[],liars:ready,...(source === 'bank' ? {source:'bank' as const} : {})};
  }

  /** Offline practice truth/liar riddle from the handcrafted bank (no model call). */
  practiceLiars(id:string|undefined):CodeCreation {
    const room = this.#room(id);
    if (room.challengeJob) throw new ApiFailure(409,'An agent is already trying a challenge.');
    const bags = this.#bags.get(room) ?? {};
    this.#bags.set(room,bags);
    const bag = bags.liars ??= new ShuffleBag(liarsBank.length,process.env.UNDERLOCK_FIXED_PRACTICE === '1');
    let entry = liarsBank[bag.next()]!;
    for (let tries = 0;!checkedPractice(entry.puzzle) && tries < liarsBank.length;tries++) entry = liarsBank[bag.next()]!;
    if (!checkedPractice(entry.puzzle)) throw new ApiFailure(503,'No practice riddle passed its checks.');
    return {...this.#openLiars(room,entry.puzzle,liarsPublic(entry.puzzle,entry.difficulty),[],'A hand-written practice riddle from the workshop bank. No AI wrote it.','bank'),...stamp(practiceOrigin())};
  }

  #activeLiars(id:string|undefined,boardId:string):LiarsSession {
    const game = this.#room(id).liars;
    if (!game || game.id !== boardId) throw new ApiFailure(404,'That riddle is no longer active.');
    return game;
  }

  guessLiars(id:string|undefined,boardId:string,states:unknown):LiarsCheck {
    const room = this.#room(id);
    const game = this.#activeLiars(id,boardId);
    if (!validStates(game.puzzle,states,false)) throw new ApiFailure(400,'Pick truth, lie or undecided for every person.');
    const picks:LiarsStates = states;
    const policy = checkPolicy(game.board.difficulty);
    if (!game.solved && policy.cap !== undefined && game.attempts >= policy.cap) throw new ApiFailure(429,NO_CHECKS);
    if (!game.solved) {
      game.attempts++;
      if (validStates(game.puzzle,picks,true) && isLiarsSolved(game.puzzle,picks)) {
        game.solved = true;
        this.#recordBoardPerformance(room,game.attempts,game.hints,game.readyAt,game.board.difficulty === 'hard' ? 240_000 : 360_000);
      }
    }
    const contradicted = game.solved ? [] : contradictedSpeakers(game.puzzle,picks);
    const left = policy.cap === undefined ? {} : {checksLeft:Math.max(0,policy.cap - game.attempts)};
    if (policy.detail === 'full') return {matched:game.solved,contradicted,attempts:game.attempts};
    return {matched:game.solved,...(policy.detail === 'count' ? {brokenCount:contradicted.length} : {}),attempts:game.attempts,...left};
  }

  hintLiars(id:string|undefined,boardId:string,states?:unknown):{text:string;used:number} {
    const game = this.#activeLiars(id,boardId);
    if (states !== undefined && !validStates(game.puzzle,states,false)) throw new ApiFailure(400,'Pick truth, lie or undecided for every person.');
    if (game.hints >= 3) throw new ApiFailure(429,NO_HINTS);
    game.hints = Math.min(game.hints + 1,3);
    return {text:liarsHint(game.puzzle,states as LiarsStates|undefined,game.hints,game.board.difficulty),used:game.hints};
  }

  revealLiars(id:string|undefined,boardId:string):{steps:ChallengeStep[];states:LiarsStates;walkthrough:Walkthrough} {
    const game = this.#activeLiars(id,boardId);
    const cap = checkPolicy(game.board.difficulty).cap;
    if (!game.hints && !game.solved && !(cap !== undefined && game.attempts >= cap)) throw new ApiFailure(409,'Try a hint before opening the walkthrough.');
    game.walkthrough ??= buildLiarsWalkthrough(game.puzzle);
    game.revealed = true;
    return {steps:game.steps,states:game.puzzle.solution.map(truth => truth ? 1 : 0),walkthrough:game.walkthrough};
  }

  /** Follow-up questions about an opened walkthrough. Independent of puzzle generation: own budget, no start cooldown. */
  async askTutor(id:string|undefined,input:{kind:'logic'|'liars'|'assembly';boardId:string;step:number;message:unknown;history?:unknown},disconnect?:AbortSignal,remote?:string):Promise<{reply:string;questionsLeft:number}> {
    const room = this.#room(id);
    let game:LogicSession|LiarsSession|NonNullable<Room['assembly']>;
    if (input.kind === 'logic') game = this.#activeLogic(id,input.boardId);
    else if (input.kind === 'liars') game = this.#activeLiars(id,input.boardId);
    else game = this.#activeAssembly(id,input.boardId);
    if (!game.revealed && !game.solved) throw new ApiFailure(409,'Open the walkthrough first.');
    let walkthrough:Walkthrough|undefined;
    let title:string,story:string|undefined,publicText:string[];
    if (input.kind === 'logic') {
      const logic = game as LogicSession;
      walkthrough = logic.walkthrough ??= buildLogicWalkthrough(logic.puzzle,logic.board.difficulty);
      ({title,story} = logic.board);
      publicText = logic.board.clues;
    } else if (input.kind === 'liars') {
      const liars = game as LiarsSession;
      walkthrough = liars.walkthrough ??= buildLiarsWalkthrough(liars.puzzle);
      ({title,story} = liars.board);
      publicText = liars.board.statements.map(statement => `${statement.speaker}: “${statement.text}”`);
    } else {
      const assembly = game as NonNullable<Room['assembly']>;
      if (!assembly.walkthrough && assembly.rules?.length) assembly.walkthrough = buildAssemblyWalkthrough(assembly.board,assembly.solution,assembly.rules);
      walkthrough = assembly.walkthrough;
      title = assembly.board.title;
      publicText = assembly.board.clues;
    }
    if (!walkthrough) throw new ApiFailure(409,'Open the walkthrough first.');
    const roomKey = id!;
    const boardKey = `${input.kind}:${input.boardId}`;
    const locked = this.#tutorGuard.checkLockout(roomKey,remote);
    if (!locked.ok) throw new ApiFailure(locked.status,locked.message,locked.retryAfter);
    const checked = checkInput(input.message);
    if (!checked.ok) throw new ApiFailure(400,'Write a question of up to 400 characters.');
    const message = checked.text;
    const verdict = classify(checked.cleaned,{markerTampering:checked.markerTampering});
    const asked = game.questions ?? 0;
    if (verdict.level === 'block') {
      this.#tutorGuard.signal('tutor-blocked');
      const strike = this.#tutorGuard.strike(roomKey,remote);
      if (!strike.ok) throw new ApiFailure(strike.status,strike.message,strike.retryAfter);
      return {reply:TUTOR_REFUSAL,questionsLeft:Math.max(0,TUTOR_QUESTIONS - asked)};
    }
    if (verdict.level === 'suspect') this.#tutorGuard.signal('tutor-suspect');
    const transport = this.#options.routing?.tutorTransport ?? this.#options.transport;
    if (!transport) throw new ApiFailure(503,'The tutor needs a live model connection.');
    if (asked >= TUTOR_QUESTIONS) throw new ApiFailure(429,'You have used all questions for this puzzle.');
    const repeat = this.#tutorGuard.cached(roomKey,boardKey,message);
    if (repeat !== undefined) return {reply:repeat,questionsLeft:TUTOR_QUESTIONS - asked};
    const tutor = room.tutor ??= {busy:false};
    if (tutor.busy) throw new ApiFailure(409,'The tutor is still answering your last question.');
    const time = this.#time();
    if (tutor.lastAt !== undefined && time - tutor.lastAt < 2_000) throw new ApiFailure(429,'Wait a moment before asking again.',2);
    const admitted = this.#tutorGuard.admit(roomKey,boardKey,remote);
    if (!admitted.ok) throw new ApiFailure(admitted.status,admitted.message,admitted.retryAfter);
    tutor.busy = true;
    tutor.lastAt = time;
    let outcome:'ok'|'failure'|'neutral' = 'neutral';
    const budget = new ModelBudget({maxCalls:1,timeoutMs:20_000,...(disconnect ? {signal:disconnect} : {})});
    try {
      const stepIndex = Math.max(0,Math.min(walkthrough.steps.length - 1,Math.trunc(input.step) || 0));
      const result = await askTutor({transport,pool:this.#pool,budget},transport,{
        kind:input.kind,title,...(story ? {story} : {}),publicText,walkthrough,stepIndex,message,
        history:this.#tutorGuard.history(roomKey,boardKey),
      },{suspect:verdict.level === 'suspect'});
      if (!result.ok) {
        outcome = result.reason === 'unavailable' ? 'failure' : 'neutral';
        throw new ApiFailure(503,'The tutor could not answer. Try again.',5);
      }
      if (result.leaked) {
        this.#tutorGuard.signal('tutor-leak');
        return {reply:result.reply,questionsLeft:Math.max(0,TUTOR_QUESTIONS - asked)};
      }
      outcome = 'ok';
      game.questions = asked + 1;
      this.#tutorGuard.record(roomKey,boardKey,message,result.reply);
      return {reply:result.reply,questionsLeft:TUTOR_QUESTIONS - game.questions};
    } finally {
      budget.dispose();
      tutor.busy = false;
      this.#tutorGuard.finish(roomKey,boardKey,outcome);
    }
  }

  #stageChallenge(room:Room,spec:PuzzleSpec,actions:number,experience:Snapshot['experience']|undefined,origin:Origin):string {
    const checked = verifyStarter(spec);
    const token = randomUUID();
    room.challengeReady = {
      token,origin,spec:checked.spec,signature:checked.signature,
      accepted:{shortestPath:checked.shortestPath,blindActions:actions,revised:false},
      ...(experience ? {experience} : {}),
    };
    return token;
  }

  async #withChallenge<T>(id:string|undefined,disconnect:AbortSignal,maxCalls:number,
    run:(context:AgentContext,room:Room)=>Promise<T>,autoRetry=false):Promise<T> {
    const room = this.#room(id);
    const transport = this.#options.transport;
    if (!transport) throw new ApiFailure(503,'Connect LiteLLM to let the agent try a challenge.');
    if (autoRetry && this.#pool.exhausted) throw new ApiFailure(503,'The local model-call allowance has been used.');
    if (room.challengeJob) throw new ApiFailure(409,'An agent is already trying a challenge.');
    const time = this.#time();
    if (room.challengeStartedAt !== undefined && time - room.challengeStartedAt < 5_000) {
      throw new ApiFailure(429,'Wait a few seconds before starting another challenge.');
    }
    const job = new AbortController();
    const signal = AbortSignal.any([job.signal,disconnect]);
    const budget = new ModelBudget({maxCalls,timeoutMs:this.#options.jobTimeoutMs ?? 150_000,signal});
    room.challengeStartedAt = time;
    room.challengeJob = job;
    try {
      const result = await run({transport,pool:this.#pool,budget},room);
      if (signal.aborted) throw new ApiFailure(409,'The generation request was interrupted.');
      if (autoRetry && result && typeof result === 'object' && 'status' in result && result.status !== 'verified') {
        if (this.#pool.exhausted) throw new ApiFailure(503,'The local model-call allowance has been used.');
        if (budget.transportFailure === 'rate-limit') throw new ApiFailure(429,'The model gateway reached its request limit. Try again later.');
        if (budget.transportFailure === 'provider') throw new ApiFailure(503,'The model gateway could not complete the request. Try again later.');
      }
      return result;
    } finally {
      budget.dispose();
      room.challengeJob = undefined;
      try {this.#options.onUsage?.(budget.stats);} catch {this.#reportInternal();}
    }
  }

  #snapshot(room:Room):Snapshot {
    const brief = this.#options.transport ? this.#brief(room) : undefined;
    const selected = room.prefetched && room.bankOpened >= 3 ? room.prefetched : room.token;
    const bankQueue = this.#bank.length && selected ? {
      ...room.queue,status:'ready' as const,readyToken:selected.token,
      stage:selected.accepted ? 'Verified + blind tested' : 'Puzzle ready',
      message:selected.accepted ? `Blind playtester solved in ${selected.accepted.blindActions} moves. Open when you're ready.` :
        selected.replay ? 'A previous puzzle is ready to replay.' : 'An Expert workshop puzzle is ready to play.',
      availableSource:selected.accepted ? 'generated' as const : 'bank' as const,
      bankRemaining:Math.max(0,3-room.bankOpened),
      ...(selected.accepted ? {available:{revised:selected.accepted.revised,blindActions:selected.accepted.blindActions}} : {}),
      ...(room.background ? {background:room.background} : {}),
    } : room.queue;
    return {
      game:{...room.game.inspect(),provenance:room.origin.provenance,verifiedBy:[...room.origin.verifiedBy],...(room.origin.howToPlay ? {howToPlay:room.origin.howToPlay} : {})},
      queue:brief
        ? {...bankQueue,nextDifficulty:brief.difficulty,nextMechanic:brief.mechanic,
          difficultyMode:room.difficultyOverride ? 'manual' : 'adaptive',mechanicPreference:room.mechanicPreference}
        : {...bankQueue,...(this.#bank.length ? {mechanicPreference:room.mechanicPreference} : {})},
      mode:brief ? 'live' : 'library',
      calibrated:room.calibrated,
      recommendedStudioDifficulty:this.#studioDifficulty(room),
      ...(room.experience ? {experience:room.experience} : {}),
    };
  }

  #selectBank(room:Room,difficulty:Difficulty):ReturnType<typeof verifyStarter>|undefined {
    const brief = this.#brief(room);
    const distance = (item:ReturnType<typeof verifyStarter>) =>
      (item.spec.mechanic === brief.mechanic ? 0 : 4) +
      Math.abs(DIFFICULTIES.indexOf(item.spec.difficulty) - DIFFICULTIES.indexOf(difficulty));
    const candidates = this.#bank.filter(candidate=>candidate.spec !== room.spec);
    const available = candidates.filter(candidate=>!room.bankSeen.has(candidate.signature));
    return (available.length ? available : candidates).sort((a,b)=>distance(a)-distance(b))[0];
  }

  #bankNext(room:Room):void {
    if (!this.#bank.length || room.token) return;
    const selected = this.#selectBank(room,this.#brief(room).difficulty) ?? this.#bank[0];
    room.token = {token:randomUUID(),spec:selected.spec,signature:selected.signature,shortestPath:selected.shortestPath,
      replay:room.bankSeen.has(selected.signature),origin:fixedOrigin('workshop-bank')};
    room.queue = {status:'ready',stage:'Puzzle ready',readyToken:room.token.token,message:'A workshop puzzle is ready to play.'};
  }

  #libraryNext(room:Room):void {
    const pick = LIBRARY[(LIBRARY.findIndex(({spec}) => spec === room.spec) + 1) % LIBRARY.length];
    const token = randomUUID();
    room.token = {token,spec:pick.spec,signature:pick.signature,origin:fixedOrigin('starter')};
    room.queue = {
      status:'ready',stage:'Workshop library',readyToken:token,nextDifficulty:pick.spec.difficulty,nextMechanic:pick.spec.mechanic,
      message:this.#options.libraryMessage ?? 'AI generation is not configured. A workshop prototype is ready.',
    };
  }

  #changeBrief(room:Room, before:Brief, reselectBank=false):void {
    if (this.#briefKey(before) === this.#briefKey(this.#brief(room))) return;
    if (this.#bank.length) {
      room.job?.controller.abort();
      room.job = undefined;
      room.prefetched = undefined;
      room.background = undefined;
      if (reselectBank && room.token) {
        const previous = room.token;
        room.token = undefined;
        this.#bankNext(room);
        const replacement = room.token as Ready|undefined;
        if (replacement?.signature === previous.signature) {
          room.token = previous;
          room.queue = {...room.queue,readyToken:previous.token};
        }
      }
      if (room.bankOpened >= 3 && room.actions >= 5) this.#start(room);
      return;
    }
    const restart = room.job || room.token || room.everGenerated;
    room.job?.controller.abort();
    room.job = undefined;
    room.token = undefined;
    room.queue = {status:'idle',stage:'Idle',message:'Ask the workshop to design a new puzzle.'};
    if (restart) this.#start(room);
  }

  #recordPerformance(room:Room, solved:boolean):void {
    if (room.recorded || (!solved && room.actions < 3 && !room.hints)) return;
    room.recorded = true;
    const quick = this.#withinSolveWindow(room.firstMoveAt,30_000 + room.shortestPath * 8_000);
    const score = solved && quick && room.hints === 0 && room.resets === 0 && room.actions <= room.shortestPath + 2 ? 1 :
      !solved || room.hints >= 2 || room.actions > room.shortestPath * 2 + 2 ? -1 : 0;
    record(room.globalTrend,score);
    record(room.trends[room.spec.mechanic],score);
  }

  #withinSolveWindow(startedAt:number|undefined,windowMs:number):boolean {
    if (startedAt === undefined) return false;
    const elapsed = this.#time() - startedAt;
    return elapsed >= 0 && elapsed <= windowMs;
  }

  #recordBoardPerformance(room:Room,attempts:number,hints:number,readyAt:number|undefined,windowMs:number):void {
    const score = hints === 0 && attempts <= 2 && this.#withinSolveWindow(readyAt,windowMs) ? 1 :
      hints >= 2 || attempts >= 5 ? -1 : 0;
    record(room.globalTrend,score);
  }

  dispatch(id:string|undefined, puzzleId:string, command:Command):Snapshot {
    const room = this.#room(id);
    const current = room.game.inspect();
    if (current.scene.id !== puzzleId) throw new ApiFailure(409,'The active machine changed. Refresh its controls.');
    const time = this.#time();
    if (time - room.mutationWindow.startsAt >= 60_000) room.mutationWindow = {startsAt:time,count:0};
    if (++room.mutationWindow.count > 120) throw new ApiFailure(429,'Too many workshop actions. Try again in a moment.');
    const before = this.#brief(room);

    switch (command.type) {
      case 'action': {
        try {
          const next = room.game.act(command.actionId);
          if (!current.observation.solved) {
            room.firstMoveAt ??= time;
            room.actions++;
            if (next.observation.solved) {
              this.#recordPerformance(room,true);
              if (this.#bank.length) {
                if (this.#options.transport) this.#changeBrief(room,before);
                if (room.bankOpened >= 3 && !room.background) this.#start(room);
              } else if (this.#options.transport && room.queue.status !== 'unavailable') {
                this.#changeBrief(room,before);
                if (room.queue.status === 'idle') this.#start(room);
              }
            }
            else if (this.#bank.length && room.bankOpened >= 3 && room.actions >= 5 && !room.background) this.#start(room);
          }
        } catch (error) {
          if (error instanceof UnknownActionError) throw new ApiFailure(400,'That control is not on this machine.');
          throw error;
        }
        break;
      }
      case 'reset': room.resets++; room.game.reset(); break;
      case 'hint':
        if (!current.observation.solved) {room.hints++; room.game.hint();}
        break;
      case 'prepare':
        if (!this.#bank.length && room.queue.status === 'idle') this.#start(room);
        break;
      case 'retry':
        if (this.#bank.length && room.background?.status === 'unavailable') this.#start(room);
        else if (room.queue.status === 'unavailable') this.#start(room);
        break;
      case 'difficulty':
        if (this.#options.transport) {
          const currentLevel = DIFFICULTIES.indexOf(before.difficulty);
          const targetLevel = Math.max(0,Math.min(DIFFICULTIES.length - 1,currentLevel + (command.direction === 'harder' ? 1 : -1)));
          room.difficultyOverride = command.direction === 'adaptive' ? undefined : DIFFICULTIES[targetLevel];
          this.#changeBrief(room,before,true);
        }
        break;
      case 'calibrate': {
        const {mechanic,pace} = command.profile;
        const level = {guided:0,balanced:1,expert:2,master:3}[pace];
        room.mechanicPreference = mechanic;
        room.globalTrend = {...trend(),level};
        room.trends = mechanicTrends();
        room.difficultyOverride = undefined;
        if (!room.calibrated && !room.actions && !room.hints && !room.resets && room.recent.length === 1 &&
            room.spec === LIBRARY[0].spec && (!this.#options.transport || room.queue.status === 'idle' || this.#bank.length > 0)) {
          const starter = STARTER_BY_SOURCE.get(starterFor(mechanic,DIFFICULTIES[level]))!;
          if (starter.spec !== room.spec) {
            room.frequencies[room.spec.mechanic]--;
            room.spec = starter.spec;
            room.origin = fixedOrigin('starter');
            room.shortestPath = starter.shortestPath;
            room.game = createGame(starter.spec,{id:randomUUID(),source:'seed'});
            room.frequencies[starter.spec.mechanic]++;
            room.recent = [starter.spec.mechanic];
            if (this.#bank.length) {room.token = undefined; this.#bankNext(room);}
            else if (!this.#options.transport) this.#libraryNext(room);
          }
        }
        room.calibrated = true;
        if (this.#options.transport || this.#bank.length) this.#changeBrief(room,before,true);
        break;
      }
      case 'mechanic':
        if (this.#options.transport || this.#bank.length) {
          room.mechanicPreference = command.mechanic;
          this.#changeBrief(room,before,true);
        }
        break;
      case 'open': {
        const item = [room.token,room.prefetched,room.challengeReady].find(ready => ready?.token === command.readyToken);
        if (!item) throw new ApiFailure(409,'That next puzzle is no longer ready.');
        if (item === room.challengeReady) room.challengeReady = undefined;
        const previousJob = room.job;
        const priorPrefetched = room.prefetched;
        this.#recordPerformance(room,current.observation.solved);
        room.spec = item.spec;
        room.origin = item.origin;
        remember(room.seen,item.signature);
        room.experience = item.experience;
        if (!item.experience) {
          room.previousFormat = {kind:'machine',streak:1};
          room.trial = undefined;
        }
        room.game = createGame(item.spec,{id:randomUUID(),source:item.accepted ? 'generated' : 'seed'});
        room.shortestPath = item.accepted?.shortestPath ?? item.shortestPath ??
          LIBRARY.find(({spec}) => spec === item.spec)?.shortestPath ?? 2;
        room.recorded = false;
        room.firstMoveAt = undefined;
        room.actions = room.hints = room.resets = 0;
        room.recent = [...room.recent.slice(-3),item.spec.mechanic];
        room.frequencies[item.spec.mechanic]++;
        room.token = undefined;
        if (this.#bank.length && !item.accepted) {
          room.bankSeen.add(item.signature);
          room.bankOpened++;
        }
        if (item.accepted) room.everGenerated = true;
        if (this.#bank.length) {
          const nextKey = this.#briefKey(this.#brief(room));
          const staleJob = previousJob && previousJob.key !== nextKey;
          if (staleJob) {previousJob.controller.abort(); room.job = undefined;}
          if (item === priorPrefetched || priorPrefetched?.briefKey !== nextKey) room.prefetched = undefined;
          if (!room.job && !room.prefetched) room.background = undefined;
          this.#bankNext(room);
          if (staleJob && room.bankOpened >= 3) this.#start(room);
        } else if (this.#options.transport) this.#start(room);
        else this.#libraryNext(room);
        break;
      }
    }

    return this.#snapshot(room);
  }

  /** Cheap wording model and operator counters for the repair and review loop. */
  #repairOptions() {
    return {
      wording:this.#options.routing?.tutorTransport,
      onSignal:(code:RepairSignal) => {try { this.#options.onDiagnostic?.(code); } catch { /* Diagnostics cannot interrupt generation. */ }},
    };
  }

  #reportInternal():void {
    // Emit one fixed operator code, never raw errors, model output, or identifiers.
    try { this.#options.onDiagnostic?.('internal'); } catch { /* Diagnostics cannot interrupt play. */ }
  }

  #start(room:Room):void {
    if (this.#options.automaticGeneration === false) return;
    const {transport,routing,jobTimeoutMs=85_000,batchSize=1,onUsage} = this.#options;
    const bankMode = this.#bank.length > 0;
    if (!transport || room.job || room.prefetched || (!bankMode && room.token)) return;
    const time = this.#time();
    room.starts = room.starts.filter((at) => time - at < 60_000);
    if (room.starts.length >= 4) {
      if (bankMode) room.background = {status:'unavailable',stage:'Cooling down'};
      else room.queue = {status:'unavailable',stage:'Cooling down',message:'The workshop reached its short-term generation limit. Retry in a minute.'};
      return;
    }
    room.starts.push(time);
    const brief = this.#brief(room);
    const job:Generation = {key:this.#briefKey(brief),controller:new AbortController()};
    room.job = job;
    if (bankMode) room.background = {status:'generating',stage:GENERATION_STAGES.designing};
    else room.queue = {status:'generating',stage:GENERATION_STAGES.designing,message:'Your current machine stays playable.'};

    const stillCurrent = ():boolean =>
      room.job === job && !job.controller.signal.aborted && !room.prefetched &&
      (bankMode || !room.token) && job.key === this.#briefKey(this.#brief(room));
    const excludedSignatures = new Set([...this.#recentSignatures,...room.seen]);
    const budget = new ModelBudget({maxCalls:30,timeoutMs:jobTimeoutMs,signal:job.controller.signal});

    const candidate = async ():Promise<'accepted'|FailureKind> => {
      try {
        const result = await runCandidate({transport,pool:this.#pool,budget},brief,{
          excludedSignatures,
          routing,
          onStage:(stage) => {
            if (stillCurrent()) {
              if (bankMode) room.background = {status:'generating',stage:GENERATION_STAGES[stage]};
              else room.queue = {...room.queue,stage:GENERATION_STAGES[stage]};
            }
          },
        });
        if (!result.accepted || !stillCurrent()) return failureKind(result);
        return this.#accept(room,job,result.accepted,result.revised,withGuidance(generatedOrigin('designed',budget.roles),result.accepted.howToPlay)) ? 'accepted' : 'rejected';
      } catch {
        this.#reportInternal();
        return 'internal';
      }
    };

    const candidates = Array.from({length:batchSize === 2 ? 2 : 1},candidate);
    void Promise.allSettled(candidates).then((results) => {
      budget.dispose();
      try { onUsage?.(budget.stats); } catch { this.#reportInternal(); }
      const observed = new Set(results.map((result) => {
        if (result.status === 'fulfilled') return result.value;
        this.#reportInternal();
        return 'internal';
      }));
      if (!stillCurrent()) return;
      room.job = undefined;
      const kind = (['internal','exhausted','timeout','limited','unavailable','rejected'] as const)
        .find((value) => observed.has(value)) ?? 'rejected';
      if (bankMode) room.background = {status:'unavailable',stage:FAILURES[kind].stage};
      else room.queue = {status:'unavailable',...FAILURES[kind]};
    });
  }

  #accept(room:Room, job:Generation, accepted:AcceptedCandidate, revised:boolean, origin:Origin):boolean {
    // Atomic with respect to the event loop: no awaits between latest-brief, duplicate, and slot checks.
    const {signature,spec,blindActions,shortestPath} = accepted;
    const brief = this.#brief(room);
    if (room.job !== job || room.prefetched || (!this.#bank.length && room.token) || job.controller.signal.aborted || job.key !== this.#briefKey(brief) ||
        brief.difficulty !== spec.difficulty || brief.mechanic !== spec.mechanic ||
        this.#recentSignatures.has(signature) || room.seen.has(signature)) return false;

    this.#recentSignatures.add(signature);
    if (this.#recentSignatures.size > MAX_RECENT_SIGNATURES) {
      const oldest = this.#recentSignatures.values().next().value;
      if (oldest !== undefined) this.#recentSignatures.delete(oldest);
    }
    room.seen.add(signature);
    // Session walk history is bounded separately from the shared recent queue.
    if (room.seen.size > 64) {
      const oldest = room.seen.values().next().value;
      if (oldest !== undefined) room.seen.delete(oldest);
    }
    const token = randomUUID();
    const ready:Ready = {token,spec,signature,origin,briefKey:job.key,accepted:{revised,blindActions,shortestPath}};
    if (this.#bank.length) {
      room.prefetched = ready;
      room.background = undefined;
    } else {
      room.token = ready;
      room.queue = {
        status:'ready',stage:'Verified + blind tested',readyToken:token,
        message:`Blind playtester solved in ${blindActions} moves. Open when you're ready.`,
        available:{revised,blindActions},
      };
    }
    room.job = undefined;
    job.controller.abort();
    return true;
  }

  shutdown():void {
    for (const [id,room] of this.#rooms) this.#drop(id,room);
  }
}
