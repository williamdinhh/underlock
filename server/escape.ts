import type {AssemblyBoard, ChallengeStep} from '../shared/challenge.ts';
import {checkCandidateDraft,playtest} from './agents.ts';
import type {AgentContext} from './agents.ts';
import {createAssembly} from './assembly.ts';
import type {PuzzleSpec,RuleNode} from './schema.ts';

type ExitPattern = 'alternate'|'return'|'hold';

function compileExit(title:string,pattern:ExitPattern):PuzzleSpec {
  const routes = pattern === 'alternate' ? [1,0,1] : pattern === 'return' ? [1,1,0,1] : [1,0,0,1];
  const nodes:RuleNode[] = [];
  for (let stage=0;stage<routes.length;stage++) for (const orientation of [0,1]) {
    const id=`stage${stage}route${orientation}`;
    const correct=orientation===routes[stage];
    const next=stage===routes.length-1 ? 'open' : `stage${stage+1}route${orientation}`;
    const signals={route:orientation,progress:stage};
    const cue=`The next passage's notch points ${routes[stage] ? 'right' : 'left'}.`;
    const message=stage===0 ? `The route points ${orientation ? 'right' : 'left'}. No passages are recorded. ${cue}` :
      `Passage ${stage} recorded. The route points ${orientation ? 'right' : 'left'}. ${cue}`;
    nodes.push({id,signals,moves:{turn:`stage${stage}route${1-orientation}`,send:correct ? next : `${id}blocked`},message});
    if (!correct) nodes.push({id:`${id}blocked`,signals,moves:{turn:`stage${stage}route${1-orientation}`},
      message:`The shuttle met a closed passage on the ${orientation ? 'right' : 'left'}. The progress indicator stayed at ${stage}. ${cue}`});
  }
  nodes.push({id:'open',solved:true,signals:{route:1,progress:3,exit:1},message:'The final passage is recorded. The exit gate opens.'});
  return {
    title,goal:'Route the shuttle through the passages to open the exit gate.',mechanic:'routing',difficulty:'hard',
    hint:'Send the shuttle to test a route. A blocked passage keeps the progress indicator unchanged.',
    parts:[
      {id:'route',label:'Route lever',kind:'lever',color:'#829ab1',position:[-2,0.9]},
      {id:'shuttle',label:'Shuttle button',kind:'button',color:'#dbb773',position:[0,0.9]},
      {id:'progress',label:'Passage indicator',kind:'light',color:'#d8bd81',position:[2,0.9]},
      {id:'exit',label:'Exit gate',kind:'gate',color:'#91b39c',position:[0,-1]},
    ],
    actions:[{id:'turn',partId:'route',label:'Turn route lever'},{id:'send',partId:'shuttle',label:'Send shuttle'}],
    initial:'stage0route0',nodes,
  };
}

/** Generate and blind-verify the mechanical exit shared by escape experiences. */
export async function createEscapeMachine(context:AgentContext,excludedSignatures?:ReadonlySet<string>):Promise<{
  spec?:PuzzleSpec;actions?:number;steps:ChallengeStep[];summary:string;
}> {
  let title:string|undefined, pattern:ExitPattern|undefined;
  try {
    const response=await context.pool.complete(context.transport,{messages:[
      {role:'system',content:'Design a mechanical escape exit. Return only JSON: {"title":"short evocative title","pattern":"alternate", "return", or "hold"}. Choose one pattern and give a title with no instructions.'},
      {role:'user',content:'Create one routing machine seed.'},
    ],maxTokens:160},context.budget);
    const raw=response.message.content?.trim() ?? '';
    if (Buffer.byteLength(raw)>2000) throw Error('oversized');
    const value:unknown=JSON.parse(/^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(raw)?.[1] ?? raw);
    if (value && typeof value==='object' && !Array.isArray(value)) {
      const seed=value as Record<string,unknown>;
      if (typeof seed.title==='string' && seed.title.trim().length>0 && seed.title.length<=60 && !/[\p{Cc}\p{Cf}]/u.test(seed.title) && (seed.pattern==='alternate' || seed.pattern==='return' || seed.pattern==='hold')) {
        title=seed.title.trim();pattern=seed.pattern;
      }
    }
  } catch { /* Invalid seeds and unavailable models cannot produce a station. */ }
  if (!title || !pattern || context.budget.signal.aborted) return {steps:[],summary:'The final station seed could not be created.'};
  const spec=compileExit(title,pattern);
  const checked=checkCandidateDraft(spec,{mechanic:'routing',difficulty:'hard'},excludedSignatures);
  if (!checked.ok || checked.checked.shortestPath<6 || checked.checked.spec.nodes.filter(node=>node.solved).length!==1) {
    return {steps:[],summary:'The final station did not pass machine validation or was already used.'};
  }
  const steps:ChallengeStep[]=[];
  const tested=await playtest(context,checked.checked.spec,undefined,(label,game)=>steps.push({label,game,observation:game.observation.message}));
  if (!tested.passed || context.budget.signal.aborted) return {steps:[],summary:'The final station could not be verified by a blind playtest.'};
  return {spec:checked.checked.spec,actions:tested.actions,steps,summary:'The final station passed a blind playtest.'};
}

/** Create two individually verified stations. The caller controls progression between them. */
export async function createEscape(context:AgentContext,excludedSignatures?:ReadonlySet<string>):Promise<{
  board?:AssemblyBoard;
  solution?:string[];
  steps:ChallengeStep[];
  summary:string;
  machine?:PuzzleSpec;
  machineSteps?:ChallengeStep[];
}> {
  const assembly = await createAssembly(context,'master');
  if (!assembly.board || !assembly.solution || context.budget.signal.aborted) {
    return {steps:[],summary:'The assembly station could not be verified.'};
  }

  const machine = await createEscapeMachine(context,excludedSignatures);
  if (!machine.spec) return {steps:[],summary:machine.summary};
  return {
    board:assembly.board,solution:assembly.solution,steps:assembly.steps,
    machine:machine.spec,machineSteps:machine.steps,
    summary:'Both stations passed independent blind playtests. Complete the assembly to open the mechanical exit station.',
  };
}
