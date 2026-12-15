import type {AssemblyBoard, ChallengeStep, CodeBoard} from '../shared/challenge.ts';
import type {AgentContext} from './agents.ts';
import {createAssembly} from './assembly.ts';
import {createCodeBoard,createLinkedBoard} from './deduction.ts';
import {createEscapeMachine} from './escape.ts';
import type {PuzzleSpec} from './schema.ts';

export type TrialStation =
  | {kind:'code';board:CodeBoard;answer:string;steps:ChallengeStep[]}
  | {kind:'assembly';board:AssemblyBoard;solution:string[];steps:ChallengeStep[]}
  | {kind:'machine';spec:PuzzleSpec;actions:number};

export type TrialLayout = 'linked'|'assembly-first'|'code-first';

/** A trial is published only after every station has passed its own blind playtest. */
export async function createTrial(context:AgentContext,layout:TrialLayout,excludedSignatures?:ReadonlySet<string>):Promise<{stations?:TrialStation[];summary:string}> {
  const stations:TrialStation[] = [];
  if (layout === 'linked') {
    const linked = await createLinkedBoard(context);
    if (context.budget.signal.aborted) return {summary:'Trial generation was cancelled before the linked locks were verified.'};
    if (linked.result.status !== 'verified' || !linked.result.board || !linked.answer || !linked.replay || !linked.second) {
      return {summary:linked.result.summary};
    }
    stations.push(
      {kind:'code',board:{...linked.result.board,stage:1},answer:linked.answer,steps:linked.replay},
      {kind:'code',board:{...linked.second.board,stage:2,sharedDigits:[...linked.answer].sort().join('')},answer:linked.second.answer,steps:linked.second.replay},
    );
  } else {
    const addAssembly = async ():Promise<string|undefined> => {
      const assembly = await createAssembly(context,'master');
      if (context.budget.signal.aborted) return 'Trial generation was cancelled before the assembly was verified.';
      if (!assembly.board || !assembly.solution) return assembly.summary;
      stations.push({kind:'assembly',board:assembly.board,solution:assembly.solution,steps:assembly.steps});
      return undefined;
    };
    const addCode = async ():Promise<string|undefined> => {
      const code = await createCodeBoard(context);
      if (context.budget.signal.aborted) return 'Trial generation was cancelled before the code board was verified.';
      if (code.result.status !== 'verified' || !code.result.board || !code.answer || !code.replay) return code.result.summary;
      stations.push({kind:'code',board:code.result.board,answer:code.answer,steps:code.replay});
      return undefined;
    };
    const generators = layout === 'assembly-first' ? [addAssembly,addCode] : [addCode,addAssembly];
    for (const generate of generators) {
      const failure = await generate();
      if (failure) return {summary:failure};
    }
  }
  const machine = await createEscapeMachine(context,excludedSignatures);
  if (!machine.spec || machine.actions === undefined || context.budget.signal.aborted) return {summary:machine.summary};
  stations.push({kind:'machine',spec:machine.spec,actions:machine.actions});
  return {stations,summary:'All three stations passed independent blind playtests.'};
}
