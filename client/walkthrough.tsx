import { lazy, Suspense, useState } from 'react';
import type { Scene } from '../shared/public.ts';
import { BenchBoundary } from './bench-fallback.tsx';
import { playGameSound, unlockGameAudio } from './game-audio.ts';
import { Icon } from './icons.tsx';
import { HowToPlayBody } from './how-to-play.tsx';
import './how-to-play.css';

const Bench = lazy(() => import('./bench.tsx'));

const practice: Scene = {
  id:'walkthrough', title:'The Practice Gate', goal:'Line up the shuttle and send it through the gate.',
  parts:[
    {id:'lever',label:'Route lever',kind:'lever',color:'#6fd9ef',position:[-2,0]},
    {id:'send',label:'Shuttle button',kind:'button',color:'#f6b963',position:[0,1]},
    {id:'gate',label:'Practice gate',kind:'gate',color:'#d9f77d',position:[2,-0.5]},
  ],
  actions:[
    {id:'lever',partId:'lever',label:'Set the route'},
    {id:'send',partId:'send',label:'Send the shuttle'},
  ],
};

function PracticePuzzle({view,sound}: {view:'tabletop'|'first-person';sound:boolean}) {
  const [routed,setRouted] = useState(false);
  const [done,setDone] = useState(false);
  const [message,setMessage] = useState('The gate is closed. Try setting the route.');
  const [log,setLog] = useState<string[]>([]);
  const [cue,setCue] = useState<{partId:string;id:number}>();
  const [showNotes,setShowNotes] = useState(false);

  function update(label:string,response:string) {
    setMessage(response);
    setLog(previous => [...previous.slice(-11),label+' · '+response]);
  }

  function act(partId:string) {
    if (done) return;
    setCue(previous => ({partId,id:(previous?.id ?? 0) + 1}));
    if (sound) unlockGameAudio();
    if (partId === 'lever') {
      setRouted(!routed);
      update('Set the route',routed ? 'The lever moved back to its starting position.' : 'The lever clicked into place. The route now points to the gate.');
      if (sound) playGameSound('changed');
    } else if (routed) {
      setDone(true);
      update('Send the shuttle','The shuttle followed the route. The gate opened.');
      if (sound) playGameSound('solved');
    } else {
      update('Send the shuttle','The shuttle hit a stop. The gate is still closed.');
      if (sound) playGameSound('action');
    }
  }

  function reset() {
    setRouted(false); setDone(false); setCue(undefined); setLog([]);
    setMessage('The gate is closed. Try setting the route.');
  }

  return <section className="practice" aria-label="Practice puzzle">
    <div className="stage-frame">
      <div className="puzzle-goal"><Icon name="target"/><div><strong>Practice goal</strong><p>{practice.goal}</p></div></div>
      <div className="stage-view">
        <BenchBoundary>
          <Suspense fallback={<p className="bench-loading">Loading the practice machine…</p>}>
            <Bench scene={practice} view={view} signals={{lever:Number(routed),gate:Number(done),send:Number(done)}}
              actionCue={cue} activePart={cue?.partId ?? null} canInteract={!done} onPick={act}/>
          </Suspense>
        </BenchBoundary>
        <div className={`observation ${done ? 'completed' : ''}`}>
          <Icon name={done ? 'check' : 'pulse'}/>
          <div role="status"><span className="micro">{done ? 'Practice complete' : 'Practice response'}</span>
            <p key={log.length} className="observation-reveal">{message}</p></div>
        </div>
      </div>
    </div>
    <div className="practice-controls">
      {practice.actions.map(action => <button type="button" key={action.id} className={!done && (routed ? action.id === 'send' : action.id === 'lever') ? 'primary' : 'quiet'}
        disabled={done} onClick={() => act(action.partId)}>{action.label}</button>)}
      <button type="button" className="quiet" disabled={done} onClick={() => update('Hint',routed ? 'Send the shuttle while the lever is set.' : 'Set the lever first to connect the route to the gate.')}><Icon name="hint"/>Practice hint</button>
      <button type="button" className="quiet" onClick={reset}><Icon name="retry"/>Reset practice</button>
      <button type="button" className="quiet" aria-expanded={showNotes} onClick={() => setShowNotes(value => !value)}><Icon name="note"/>Practice journal</button>
    </div>
    {showNotes && <section aria-label="Practice journal">
      <p>Route {routed ? 'set' : 'unset'} · Gate {done ? 'open' : 'closed'}</p>
      {log.length > 0 && <ol className="instrument-tape">{log.map((line,index) => <li key={index}>{line}</li>)}</ol>}
    </section>}
    {done && <p className="practice-next">On a live bench, solving prepares another puzzle. You decide when to open it. Settings lets you change the kind of puzzle and how hard it should be.</p>}
  </section>;
}

/** The machine's one "How to play": the template text (plus the designer's line when it passed the server check), then the practice gate. */
export function Walkthrough({view,sound,extra}: {view:'tabletop'|'first-person';sound:boolean;extra?:string}) {
  const [open,setOpen] = useState(false);
  return <details className="pipeline walkthrough" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><span><Icon name="hand"/> How to play</span><Icon name="chevron"/></summary>
    {open && <><HowToPlayBody type="machine" extra={extra}/><PracticePuzzle view={view} sound={sound}/></>}
  </details>;
}
