import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ChallengeResult, ChallengeStep, CodeBoard, CodeCreation, AssemblyBoard, CodeCoach, CodeDeduction } from '../shared/challenge.ts';
import {driftLevels,driftPractice} from '../shared/drift.ts';
import {DriftCourier} from './drift.tsx';
import {NumberGrid} from './number-grid.tsx';
import {LogicRiddle} from './logic.tsx';
import {LiarsRiddle} from './liars.tsx';
import {CompletionNotice,type PuzzleType} from './puzzle-progress.tsx';
import type { Walkthrough } from '../shared/walkthrough.ts';
import { SolutionWalkthrough } from './solution-walkthrough.tsx';
import {puzzleInfo} from './puzzle-types.ts';
import {originLabel} from './origin.ts';
import {HowToPlay} from './how-to-play.tsx';
import {Icon} from './icons.tsx';
import {recordTally,loadTally,tallyEvent} from './play-tally.ts';
import {recommend,formatToType,type PlayType,type RecommendableFormat} from './next-for-you.ts';
import {levelLabel} from './quiz-data.ts';
import type {PuzzleLevel} from '../shared/public.ts';
import './challenge.css';
import './create-panel.css';
import './assembly.css';

type Mode = 'create' | 'teaser' | 'machine' | 'idea';
type GenerateKind = 'logic-board' | 'liars-board' | 'surprise' | 'code-board' | 'assembly-board' | 'linked-board' | 'escape-board' | 'drift-board' | 'next-generated' | 'machine';
/** A request from outside the Create panel (New puzzle, Start puzzle). Each new id fires once, and only a player action creates one. */
export type GenerationRequest = {id: number; kind?: GenerateKind; difficulty?: PuzzleLevel};
const kindOf: Record<Exclude<PlayType,'sudoku'>,GenerateKind> = {logic:'logic-board',liars:'liars-board',code:'code-board',assembly:'assembly-board',linked:'linked-board',escape:'escape-board',movement:'drift-board',machine:'machine'};
/** The tally type of a board that was just opened. Later escape stations are the same play, so they are not counted again. */
function creationType(c: CodeCreation): PlayType | undefined {
  if (c.trial || c.assembly?.experience === 'escape') return 'escape';
  return c.logic ? 'logic' : c.liars ? 'liars' : c.drift ? 'movement' : c.assembly ? 'assembly' : c.board ? (c.board.stage ? 'linked' : 'code') : undefined;
}
const tallyTypeOf = (type: PuzzleType): PlayType | undefined => type === 'trial' ? 'escape' : type === 'teaser' ? undefined : type;
const ownModes = [['teaser', 'Brain teaser'], ['machine', 'Load a machine (advanced)'], ['idea', 'Design an idea']] as const;
const machinePrompt = 'A new machine with a hidden rule to find by experiment. The rule changes partway through.';
class RequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
const clues = [['1234', 1, 3], ['5678', 1, 1], ['1729', 0, 3], ['4208', 2, 2], ['7410', 0, 3]] as const;
// Public puzzle content chooses a consistent visual treatment for the life of a board.
function boardVariant(value: string): number {
  return [...value].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 0) % 3;
}

const example = `Find the four-digit code. All digits are distinct. Each clue gives the number of digits in the correct position and the total number of digits present anywhere in the code (including those in the correct position). There is exactly one answer.\n\n1234: 1 in place, 3 present\n5678: 1 in place, 1 present\n1729: 0 in place, 3 present\n4208: 2 in place, 2 present\n7410: 0 in place, 3 present`;

function Replay({ steps, summary, status, readyToken, onPlay, initiallyVisible = false, placementColumns = 3 }: { steps: ChallengeStep[]; summary: string; status: string; readyToken?: string; onPlay: (token: string) => void; initiallyVisible?: boolean; placementColumns?: 2|3 }) {
  const [visible, setVisible] = useState(initiallyVisible);
  const [step, setStep] = useState(0);
  const frames = steps.flatMap((move):ChallengeStep[] => [
    ...(move.deductions ?? []).map(({clue,deduction}) => ({label:clue,observation:deduction})),
    move,
  ]);
  const item = frames[step];
  return <section className="challenge-replay" aria-label="Solver replay">
    <div className="challenge-replay-heading"><div><h3>See how the solver did</h3></div><button type="button" onClick={() => setVisible(!visible)}>{visible ? 'Hide replay' : 'Reveal solver replay'}</button></div>
    {visible && <><p><strong>{status === 'verified' ? 'Verified result' : status === 'unsolved' ? 'Not solved' : 'Unverified attempt'}</strong> · {summary}</p>
      {status === 'unverified' && <p className="challenge-help">This attempt has no verified answer.</p>}
      {item && <article className="replay-frame" key={step}>
        <h4>{item.label}</h4>
        <p>{item.observation}</p>
        {item.evidence && <p className="challenge-evidence">{item.evidence}</p>}
        {item.placement && <div className="replay-placement" style={{gridTemplateColumns:`repeat(${placementColumns}, minmax(0, 1fr))`}} aria-label="Proposed arrangement">{item.placement.map((piece,index) => <span key={index}>{piece}</span>)}</div>}
        {item.game && <div className="replay-signals" aria-label="Part levels">{item.game.scene.parts.map(part => <span key={part.id}>{part.label} · {item.game?.observation.signals[part.id] ?? 0}</span>)}</div>}
        {item.verdict && <small>{item.verdict === 'match' ? 'Match' : item.verdict === 'miss' ? 'Miss' : 'Unverified'}</small>}
      </article>}
      <div className="challenge-replay-controls">
        <button type="button" disabled={step === 0} onClick={() => setStep(step - 1)}>Previous</button>
        <span>{frames.length ? `${step + 1} / ${frames.length}` : 'No steps'}</span>
        <button type="button" disabled={step >= frames.length - 1} onClick={() => setStep(step + 1)}>Next step</button>
        {readyToken && <button type="button" className="primary" onClick={() => onPlay(readyToken)}>Play verified machine</button>}
      </div>
    </>}
  </section>;
}

function DeductionCard({ deduction, index }: { deduction: CodeDeduction; index: number }) {
  const width = deduction.before ? Math.max(2, (deduction.remaining / deduction.before) * 100) : 0;
  return <div className="deduction-card"><div className="deduction-card-top"><span>Clue {index + 1}</span><strong>{deduction.clue.digits}</strong><span>{deduction.clue.inPlace} in place · {deduction.clue.present} present</span></div><div className="deduction-count"><span>{deduction.before.toLocaleString()} possible</span><strong>{deduction.remaining.toLocaleString()} remain</strong></div><div className="deduction-meter" aria-hidden="true"><span style={{ width: `${width}%` }} /></div></div>;
}

function AssemblyPuzzle({ board, summary, status, live = false, onPlay, onNextStation, onComplete, onAnother }: { board: AssemblyBoard & { experience?: 'escape' }; summary: string; status: string; live?: boolean; onPlay: (token: string) => void; onNextStation: (next: CodeCreation) => void; onComplete: () => void; onAnother: () => void }) {
  const [slots, setSlots] = useState<(string | null)[]>(Array(board.pieces.length).fill(null));
  const [selected, setSelected] = useState<string | null>(null);
  const [history, setHistory] = useState<(string | null)[][]>([]);
  const [hints, setHints] = useState<string[]>([]);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [solved, setSolved] = useState(false);
  const [completionDismissed,setCompletionDismissed] = useState(false);
  const [nextStation,setNextStation] = useState<CodeCreation | null>(null);
  const [finalToken, setFinalToken] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [steps, setSteps] = useState<ChallengeStep[] | null>(null);
  const [walkthrough, setWalkthrough] = useState<Walkthrough | null>(null);
  const [busy, setBusy] = useState(false);
  async function call(path: string, body: object) {
    const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Request failed.');
    return data;
  }
  function place(index: number) {
    if (busy || solved) return;
    if (!selected) { if (slots[index]) { setSelected(slots[index]); setFeedback('Piece selected. Choose a position.'); } return; }
    setHistory(previous => [...previous, slots]);
    setSlots(previous => { const next = [...previous]; const from = next.indexOf(selected); const displaced = next[index]; if (from >= 0) next[from] = displaced; next[index] = selected; return next; });
    setSelected(null); setFeedback('');
  }
  async function checkAssembly() {
    if (!board.id || solved || slots.some(slot => !slot)) return;
    setBusy(true); setFeedback('');
    try {
      const data = await call('/api/assembly-guess', { boardId: board.id, order: slots });
      if (data.matched) {
        setSolved(true);
        onComplete();
        if (data.nextStation) setNextStation(data.nextStation);
        if (typeof data.readyToken === 'string') setFinalToken(data.readyToken);
      } else {
        setFeedback('That arrangement misses a clue. Guesses left: ' + data.remaining + '.');
      }
    }
    catch (err) { setFeedback(err instanceof Error ? err.message : 'Could not check the arrangement.'); }
    finally { setBusy(false); }
  }
  async function hint() {
    if (!board.id) return; setBusy(true);
    try { const data = await call('/api/assembly-hint', { boardId: board.id, slots }); setHints(previous => [...previous, data.text]); setHintsUsed(data.used); setFeedback(data.text); recordTally('assembly','hints'); }
    catch (err) { setFeedback(err instanceof Error ? err.message : 'Could not load a hint.'); }
    finally { setBusy(false); }
  }
  async function replay() {
    if (!board.id) return; setBusy(true);
    try { const data = await call('/api/assembly-replay', { boardId: board.id }); setSteps(data.steps); setWalkthrough(data.walkthrough ?? null); recordTally('assembly','walkthrough'); }
    catch (err) { setFeedback(err instanceof Error ? err.message : 'Could not load the walkthrough.'); }
    finally { setBusy(false); }
  }
  return <section className={`assembly-board assembly-variant-${boardVariant(`${board.title}|${board.pieces.map(piece => piece.label).join('|')}`)}${board.experience === 'escape' ? ' assembly-escape' : ''}`} aria-label="Assembly puzzle"><div className="assembly-header"><h1 className="active-board-title" tabIndex={-1}>{board.title}</h1><p>{board.experience === 'escape' ? 'Arrange the pieces to satisfy the clues and unlock the final 3D station. Choose a piece, then choose a position.' : 'Choose a piece, then choose a position. Arrange all pieces to satisfy the clues.'}</p></div>
    <div className="assembly-layout"><div><h4>Workbench</h4><div className="assembly-grid" style={{gridTemplateColumns:`repeat(${board.columns}, minmax(0, 1fr))`}} aria-label="Assembly positions">{slots.map((id, i) => {
        const pieceIndex = board.pieces.findIndex(piece => piece.id === id);
        const piece = board.pieces[pieceIndex];
        return <button type="button" key={i} className={piece ? `occupied assembly-color-${pieceIndex % 3}` : ''} onClick={() => place(i)} disabled={busy || solved} aria-label={`Position ${i + 1}: ${piece?.label ?? 'empty'}`}>
          <span>{i + 1}</span>
          {piece && <span className="assembly-grid-symbol" aria-hidden="true">{['◆', '●', '▲', '■', '✦', '⬟', '◈', '◒'][pieceIndex % 8]}</span>}
          <strong>{piece?.label ?? 'Place here'}</strong>
        </button>;
      })}</div>
      <h4>Pieces</h4><div className="assembly-pieces">{board.pieces.map(piece => <button type="button" key={piece.id} aria-pressed={selected === piece.id} disabled={busy || solved} onClick={() => { setSelected(selected === piece.id ? null : piece.id); setFeedback(''); }}><span className="assembly-piece-symbol" aria-hidden="true">{['◆', '●', '▲', '■', '✦', '⬟', '◈', '◒'][board.pieces.indexOf(piece) % 8]}</span><span>{piece.label}</span>{slots.includes(piece.id) && <small>Placed</small>}</button>)}</div><p className="assembly-selection" aria-live="polite">{selected ? `${board.pieces.find(piece => piece.id === selected)?.label} selected. Choose a position.` : 'Select a piece to place or move it.'}</p>
      <div className="assembly-actions"><button type="button" disabled={!history.length || busy || solved} onClick={() => { setSlots(history[history.length - 1]); setHistory(history.slice(0, -1)); setSelected(null); setFeedback(''); }}>Undo</button><button type="button" disabled={busy || solved || (!slots.some(Boolean) && !selected && !hints.length)} onClick={() => { setSlots(Array(board.pieces.length).fill(null)); setHistory([]); setSelected(null); setHints([]); setFeedback(''); setSteps(null); setWalkthrough(null); }}>Reset board</button><button type="button" className="primary" disabled={busy || solved || slots.some(slot => !slot) || !board.id} onClick={checkAssembly}>Check arrangement</button></div>{feedback && <p role="status" className="assembly-feedback">{feedback}</p>}</div>
      <aside className="assembly-clues"><h4>Assembly clues</h4><ol>{board.clues.map((clue, i) => <li key={i}>{clue}</li>)}</ol></aside></div>
    <HowToPlay type={board.experience === 'escape' ? 'escape' : 'assembly'} live={live}/>
    {solved && !completionDismissed && <CompletionNotice title={finalToken || nextStation ? 'Station complete!' : undefined}
      detail={finalToken || nextStation ? 'Your arrangement unlocked the next station.' : 'Every piece satisfies the clues.'}
      actionLabel={finalToken ? 'Enter final station' : nextStation ? 'Continue to next station' : 'Another puzzle'}
      onAction={finalToken ? () => onPlay(finalToken) : nextStation ? () => onNextStation(nextStation) : onAnother}
      onDismiss={finalToken || nextStation ? undefined : () => setCompletionDismissed(true)}/>}
    <div className="hint-panel"><div className="hint-heading"><div><h3>Need a hint?</h3></div><button type="button" disabled={busy || solved || !board.id || hintsUsed >= 3} onClick={hint}>{hintsUsed ? 'Next hint' : 'Get a hint'}</button></div>{hints.map((text, i) => <div className="reasoning-card" key={i}><span>{text}</span></div>)}</div>
    {(hintsUsed > 0 || solved) && !steps && <div className="challenge-spoiler"><p>The walkthrough can reveal the arrangement.</p><button type="button" disabled={busy || !board.id} onClick={replay}>Reveal walkthrough · spoiler</button></div>}
    {steps && walkthrough && <section className="assembly-walkthrough" aria-label="Assembly walkthrough"><SolutionWalkthrough walkthrough={walkthrough} clues={board.clues} board={{ kind: 'assembly', pieces: board.pieces, columns: board.columns }} boardId={board.id} tutorAvailable={live} /></section>}
    {steps && !walkthrough && <Replay initiallyVisible steps={steps} summary={summary} status={status} onPlay={onPlay} placementColumns={board.columns} />}
  </section>;
}

export function ChallengeBoard({ live, onPlay, onReconnect, workspace, onWorkspace, nextRequest, onPending, onComplete, recommendedDifficulty, recommendedFormat, machine: machineView }: { live: boolean; onPlay: (readyToken: string) => Promise<boolean>; onReconnect: () => Promise<boolean>; workspace: 'machine' | 'studio' | 'puzzle'; onWorkspace: (value: 'machine' | 'studio' | 'puzzle') => void; nextRequest: GenerationRequest; onPending: (pending: boolean) => void; onComplete: (type: PuzzleType) => void; recommendedDifficulty?: 'hard' | 'expert' | 'master' | 'impossible'; recommendedFormat?: 'logic-board' | 'liars-board' | 'code-board' | 'assembly-board' | 'linked-board' | 'escape-board' | 'drift-board' | 'machine'; machine: ReactNode }) {
  const [mode, setMode] = useState<Mode>('create');
  const [prompt, setPrompt] = useState('');
  const [idea, setIdea] = useState('');
  const [usingExample, setUsingExample] = useState(true);
  const [teaserComplete,setTeaserComplete] = useState(false);
  const [privateAnswer, setPrivateAnswer] = useState('');
  const [machine, setMachine] = useState('');
  const [candidate, setCandidate] = useState('');
  const [coach, setCoach] = useState<{ boardId: string; guess: string; result: CodeCoach } | null>(null);
  const [check, setCheck] = useState('');
  const [marks, setMarks] = useState<Record<string, boolean>>({});
  const [creation, setCreation] = useState<CodeCreation | null>(null);
  const [numberGrid, setNumberGrid] = useState(false);
  const [completionDismissed,setCompletionDismissed] = useState(false);
  const nextPractice = useRef(0);
  const startedAt = useRef(0);
  const [tally,setTally] = useState(loadTally);
  const [skips,setSkips] = useState(0);
  useEffect(() => {
    const sync = () => { setTally(loadTally()); setSkips(0); };
    window.addEventListener(tallyEvent,sync);
    return () => window.removeEventListener(tallyEvent,sync);
  },[]);
  const pick = recommend(tally,{live,offset:skips,profile:{format:recommendedFormat,level:recommendedDifficulty === 'impossible' ? 'master' : recommendedDifficulty}});
  const playable = useRef<HTMLDivElement>(null);
  const movementKey = creation?.drift && `${creation.drift.variant ?? 'glide'}:${creation.drift.rows.join('|')}`;
  const activeBoardId = numberGrid ? 'number-grid' : creation?.board?.id ?? creation?.assembly?.id ?? creation?.logic?.id ?? creation?.liars?.id ?? movementKey ?? creation?.readyToken;
  useEffect(() => {
    if (workspace === 'puzzle' && activeBoardId) playable.current?.querySelector<HTMLElement>('h1, button')?.focus();
  },[workspace,activeBoardId]);
  const [difficulty, setDifficulty] = useState<'hard' | 'expert' | 'master' | 'impossible'>('expert');
  const [difficultyChosen, setDifficultyChosen] = useState(false);
  useEffect(() => { if (recommendedDifficulty && !difficultyChosen) setDifficulty(recommendedDifficulty); }, [recommendedDifficulty, difficultyChosen]);
  const [hints, setHints] = useState<CodeDeduction[]>([]);
  const [deductions, setDeductions] = useState<CodeDeduction[] | null>(null);
  const [deductionStep, setDeductionStep] = useState(0);
  const [solved, setSolved] = useState(false);
  const [replaySteps, setReplaySteps] = useState<ChallengeStep[] | null>(null);
  const [result, setResult] = useState<ChallengeResult | null>(null);
  const [pending, setPending] = useState(false);
  const [attempt,setAttempt] = useState(1);
  const [recovery, setRecovery] = useState<'retrying' | 'fallback' | null>(null);
  const [notice, setNotice] = useState('');
  useEffect(() => { onPending(pending); }, [pending, onPending]);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [controller, setController] = useState<AbortController | null>(null);
  useEffect(() => () => controller?.abort(),[controller]);
  function resetRun() { controller?.abort(); setController(null); setPending(false); setError(''); setRecovery(null); }
  function changeMode(next: Mode) { if (next !== mode) resetRun(); setMode(next); }
  async function post(url: string, input: unknown, signal?: AbortSignal) {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new RequestError(typeof data.error === 'string' ? data.error : 'The request could not be completed.',response.status);
    return data;
  }
  async function requestVerified<T extends CodeCreation|ChallengeResult>(url:string,input:unknown,signal:AbortSignal):Promise<T> {
    setAttempt(1);
    setRecovery(null);
    const fallbackAllowed = url === '/api/next-generated' || url === '/api/surprise';
    const advanced = difficulty === 'master' || difficulty === 'impossible';
    const deadline = performance.now() + (advanced ? 210_000 : 170_000);
    let failures = 0;
    let transientFailures = 0;
    let fallback = false;
    let reconnected = false;
    while (true) {
      signal.throwIfAborted();
      if (fallbackAllowed && !fallback && performance.now() >= deadline) {
        fallback = true;
        transientFailures = 0;
        setRecovery('fallback');
      }
      const started = performance.now();
      const timeout = fallback ? 10_000 : Math.max(1,Math.ceil(Math.min(115_000,deadline-started)));
      const attemptSignal = fallbackAllowed ? AbortSignal.any([signal,AbortSignal.timeout(timeout)]) : signal;
      try {
        const next = await post(fallback ? '/api/next-generated' : url,
          fallback ? {...input as object,fallback:true} : input,attemptSignal) as T;
        signal.throwIfAborted();
        if (!next || !['verified','unsolved','unverified'].includes(next.status)) throw new TypeError('The puzzle response was incomplete.');
        if (next.status !== 'unsolved') {
          return next;
        }
        if (fallback) throw new Error('A saved puzzle is unavailable. Try again shortly.');
        failures++;
        transientFailures = 0;
      } catch (error) {
        signal.throwIfAborted();
        if (fallbackAllowed && !reconnected && error instanceof RequestError && error.status === 401) {
          reconnected = true;
          if (await onReconnect()) {
            signal.throwIfAborted();
            setRecovery('retrying');
            setAttempt(value=>value+1);
            continue;
          }
        }
        const temporary = attemptSignal.aborted || error instanceof TypeError || error instanceof RequestError &&
          [409,429,500,502,503,504].includes(error.status);
        if (!temporary) throw error;
        failures++;
        transientFailures++;
        if (fallback && transientFailures >= 3 || !fallbackAllowed && transientFailures >= 3) throw error;
      }
      if (fallbackAllowed && !fallback && failures >= 3) {
        fallback = true;
        transientFailures = 0;
        setRecovery('fallback');
      } else if (!fallback) {
        setAttempt(value=>value+1);
        setRecovery('retrying');
      }
      // Every retry gets a fresh job budget after the room's start cooldown.
      await new Promise<void>((resolve,reject)=>{
        const aborted = () => {window.clearTimeout(timer); reject(signal.reason);};
        const wait = Math.max(250,5_200-(performance.now()-started));
        const delay = fallbackAllowed && !fallback ? Math.min(wait,Math.max(0,deadline-performance.now())) : wait;
        const timer = window.setTimeout(()=>{
          signal.removeEventListener('abort',aborted);
          resolve();
        }, delay);
        signal.addEventListener('abort',aborted,{once:true});
        if (signal.aborted) aborted();
      });
    }
  }
  async function acceptCreation(next: CodeCreation) {
    if (next.status !== 'verified') throw new Error(next.summary || 'No playable puzzle was created.');
    if (next.readyToken && !next.trial) {
      if (!await onPlay(next.readyToken)) throw new Error('Could not open the verified machine.');
      onWorkspace('machine');
    } else if (next.board || next.assembly || next.logic || next.liars || next.drift || next.readyToken) {
      openNextStation(next);
      onWorkspace('puzzle');
    } else {
      throw new Error(next.summary || 'No playable puzzle was created.');
    }
    if (next.provenance === 'workshop-bank' && !next.logic && !next.liars) setNotice('Opened a puzzle from the workshop bank.');
  }
  async function generate(kind: GenerateKind, options: {difficulty?: PuzzleLevel} = {}) {
    if (controller) return;
    const abort = new AbortController(); setController(abort); setPending(true); setError(''); setNotice('');
    try {
      const level = options.difficulty ?? (difficultyChosen ? difficulty : undefined);
      const input = kind === 'assembly-board' ? {difficulty:level ?? 'expert'} :
        kind === 'surprise' || kind === 'next-generated' || kind === 'drift-board' ? {difficulty:level ?? 'adaptive'} :
        kind === 'machine' ? {mode:'idea',prompt:machinePrompt} :
        // Riddles follow the difficulty picker (Expert until the player chooses another rank).
        kind === 'logic-board' || kind === 'liars-board' ? {difficulty:(options.difficulty ?? (difficulty === 'impossible' ? 'master' : difficulty))} : {};
      if (kind === 'machine') {
        const made = await requestVerified<ChallengeResult>('/api/challenge',input,abort.signal);
        if (abort.signal.aborted) return;
        if (made.status !== 'verified' || !made.readyToken) throw new Error(made.summary || 'No playable machine was created.');
        if (!await onPlay(made.readyToken)) throw new Error('Could not open the verified machine.');
      } else {
        const next = await requestVerified<CodeCreation>(`/api/${kind}`,input,abort.signal);
        if (!abort.signal.aborted) await acceptCreation(next);
      }
    }
    catch (err) { if (!abort.signal.aborted) setError(err instanceof Error ? err.message : 'Could not create a board.'); }
    finally { if (!abort.signal.aborted) { setPending(false); setController(null); } }
  }
  const previousRequest = useRef(nextRequest.id);
  useEffect(() => {
    if (nextRequest.id === previousRequest.current) return;
    previousRequest.current = nextRequest.id;
    const kind = nextRequest.kind ?? 'next-generated';
    if (live) void generate(kind,{difficulty:nextRequest.difficulty});
    // Offline, only the riddle and movement types have practice puzzles; other starters stay as they are.
    else if (kind === 'logic-board') void openLogicPractice();
    else if (kind === 'liars-board') void openLiarsPractice();
    else if (kind === 'drift-board') openMovementPractice();
    else if (kind === 'next-generated') setError('Puzzle creation is unavailable offline.');
  }, [nextRequest]);
  async function openLogicPractice() {
    if (controller) return;
    setError(''); setNotice('');
    try { await acceptCreation(await post('/api/logic-practice',{}) as CodeCreation); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not open a riddle.'); }
  }
  async function openLiarsPractice() {
    if (controller) return;
    setError(''); setNotice('');
    try { await acceptCreation(await post('/api/liars-practice',{}) as CodeCreation); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not open a riddle.'); }
  }
  function openMovementPractice() {
    const courses = [driftLevels[0],driftPractice[0],driftPractice[2],driftLevels[1],driftPractice[1],driftPractice[3],driftLevels[2]];
    const board = courses[nextPractice.current++ % courses.length];
    setError('');
    openNextStation({status:'verified',summary:'Practice route',steps:[],drift:board});
    onWorkspace('puzzle');
  }
  function finish(type: PuzzleType) {
    const counted = (creation && creationType(creation)) ?? tallyTypeOf(type);
    // An escape route counts as solved once, at its final 3D station (recorded in main.tsx).
    if (counted !== 'escape') {
      recordTally(counted,'solved');
      if (startedAt.current) recordTally(counted,'ms',Date.now() - startedAt.current);
    }
    onComplete(type);
  }
  function openNumberGrid() {
    setCreation(null); setNumberGrid(true); setError(''); setNotice(''); onWorkspace('puzzle');
    recordTally('sudoku','played'); startedAt.current = Date.now();
  }
  /** One path for every explicit "play this type" action: the cards, Next for you and Surprise-free offline practice. */
  function startType(type: PlayType, level?: PuzzleLevel) {
    if (type === 'sudoku') { openNumberGrid(); return; }
    const kind = kindOf[type];
    if (!live) {
      if (kind === 'logic-board') void openLogicPractice();
      else if (kind === 'liars-board') void openLiarsPractice();
      else if (kind === 'drift-board') openMovementPractice();
    } else void generate(kind,{difficulty:level});
  }
  function openNextStation(next: CodeCreation) {
    const type = creationType(next);
    if (type && !(next.trial && next.trial.stage > 1)) recordTally(type,'played');
    startedAt.current = Date.now();
    setNumberGrid(false);
    setCompletionDismissed(false);
    setCreation(next); setCoach(null); setCandidate(''); setCheck(''); setMarks({}); setHints([]); setDeductions(null); setReplaySteps(null); setDeductionStep(0); setSolved(false);
  }
  async function getHint() {
    if (!creation?.board) return;
    setChecking(true); setError('');
    try { const data = await post('/api/code-hint', { boardId: creation.board.id }); setHints(previous => [...previous, data.step as CodeDeduction]); recordTally(creationType(creation),'hints'); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not load a hint.'); }
    finally { setChecking(false); }
  }
  async function askCoach() {
    if (!creation?.board || hints.length === 0 || !/^\d{5}$/.test(candidate) || new Set(candidate).size !== 5) return;
    const boardId = creation.board.id; const guess = candidate;
    setChecking(true); setError(''); setCoach(null);
    try { const result = await post('/api/code-coach', { boardId, guess }) as CodeCoach; setCoach({ boardId, guess, result }); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not load the clue coach.'); }
    finally { setChecking(false); }
  }
  async function revealCodeReplay() {
    if (!creation?.board) return;
    setChecking(true); setError('');
    try { const data = await post('/api/code-replay', { boardId: creation.board.id }); setReplaySteps(data.steps as ChallengeStep[]); setDeductions(data.deductions as CodeDeduction[]); recordTally(creationType(creation),'walkthrough'); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not load the replay.'); }
    finally { setChecking(false); }
  }
  async function checkCode() {
    if (!creation?.board || solved) return;
    if (!/^\d{5}$/.test(candidate)) { setCheck('Enter exactly five digits.'); return; }
    setChecking(true); setCheck('');
    try {
      const data = await post('/api/code-guess',{boardId:creation.board.id,guess:candidate});
      if (data.matched && !data.next) finish(creation.board.stage ? 'linked' : 'code');
      if (data.matched && data.nextStation) {
        openNextStation(data.nextStation);
      } else if (data.next) {
        setCreation({...creation,board:data.next}); setCoach(null);
        setCandidate(''); setMarks({}); setHints([]); setDeductions(null); setReplaySteps(null); setDeductionStep(0);
        setCheck('First lock opened. The second uses the same digits in a different order.');
      } else {
        setSolved(data.matched);
        setCheck(data.matched ? 'You opened the lock.' : `That code misses a clue. Guesses left: ${data.remaining}.`);
      }
    }
    catch (err) { setCheck(err instanceof Error ? err.message : 'Could not check that code.'); }
    finally { setChecking(false); }
  }
  async function run() {
    if (controller) return;
    setError(''); setNotice(''); let input: unknown;
    if (mode === 'machine') { try { input = { mode, spec: JSON.parse(machine) }; } catch { setError('Enter a valid machine specification in JSON.'); return; } }
    else { const text = mode === 'idea' ? idea : usingExample ? example : prompt; if (!text.trim()) { setError('Enter a challenge first.'); return; }
      input = mode === 'teaser' ? { mode, prompt: text.trim(), ...((usingExample || privateAnswer.trim()) ? { answer: usingExample ? '4271' : privateAnswer.trim() } : {}) } : { mode, prompt: text.trim() }; }
    const abort = new AbortController(); setController(abort); setPending(true); setAttempt(1);
    try {
      const next = mode === 'idea' ? await requestVerified<ChallengeResult>('/api/challenge',input,abort.signal) :
        await post('/api/challenge',input,abort.signal) as ChallengeResult;
      if (!abort.signal.aborted) {
        setResult(next);
        if (next.readyToken && await onPlay(next.readyToken)) onWorkspace('machine');
      }
    }
    catch (err) { if (!abort.signal.aborted) setError(err instanceof Error ? err.message : 'The challenge could not be run.'); }
    finally { if (!abort.signal.aborted) { setPending(false); setController(null); } }
  }
  async function playMachine(token: string) { if (await onPlay(token)) onWorkspace('machine'); }
  function nextFromPlay() { if (live) void generate('next-generated'); else onWorkspace('studio'); }
  const scratch = <fieldset className="challenge-marks"><legend>Scratch pad · mark possible digits</legend><div>{'0123456789'.split('').map(digit => <label key={digit}><input type="checkbox" checked={!!marks[digit]} onChange={e => setMarks({ ...marks, [digit]: e.target.checked })} />{digit}</label>)}</div></fieldset>;
  const generationMessage = recovery === 'fallback' ? 'Preparing a puzzle from the workshop bank…' : attempt === 1 ? 'The AI is designing your puzzle…' : `Attempt ${attempt}. The last attempt could not finish. Trying again…`;
  return <section className="challenge-board" aria-label="Challenge board">
    {((pending && !(workspace === 'studio' && mode === 'create')) || error || notice) && <div className="challenge-generation">
      {pending && !(workspace === 'studio' && mode === 'create') && <><p className="challenge-status" role="status">{generationMessage}</p>
        {workspace !== 'studio' && <button type="button" className="quiet" onClick={resetRun}>Cancel generation</button>}</>}
      {error && <p className="challenge-error" role="alert">{error}</p>}
      {!pending && notice && <p className="challenge-status" role="status">{notice}</p>}
    </div>}
    <div hidden={workspace !== 'machine'}>{machineView}</div>
    <div hidden={workspace !== 'studio' || mode === 'create'} className="challenge-tabs" role="group" aria-label="Challenge type">{([['create', 'Create a puzzle'], ...ownModes] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={mode === value} onClick={() => changeMode(value)}>{label}</button>)}</div>
    <div className={`challenge-content${workspace !== 'studio' ? ' challenge-content-status' : ''}`} {...(workspace === 'studio' && mode !== 'create' ? {role:'group','aria-label':ownModes.find(([value]) => value === mode)?.[1]} : {})}>
      <><div hidden={workspace !== 'studio' || mode !== 'create'}>
        {pending ? <section className="next-for-you generating" aria-label="Generating your puzzle">
          <h2>Making your puzzle</h2>
          <p className="challenge-status" role="status">{generationMessage}</p>
          <div className="generating-bar" aria-hidden="true"><span /></div>
          <p className="next-reason">This can take up to two minutes. You can cancel at any time.</p>
          <div className="next-actions"><button type="button" className="quiet" onClick={resetRun}>Cancel generation</button></div>
        </section> : <section className="next-for-you" aria-label="Next for you">
          <h2>Next for you</h2>
          <p className="next-pick"><strong>{pick.type === 'sudoku' ? puzzleInfo.sudoku.title : puzzleInfo[pick.type].title}</strong></p>
          <p>{puzzleInfo[pick.type].does}</p>
          <p className="next-reason">{pick.reason}{live && pick.appliesLevel ? ` It starts at ${levelLabel(pick.level)}.` : ''}</p>
          <div className="next-actions">
            <button type="button" className="primary" disabled={pending} onClick={() => startType(pick.type,pick.level)}>Play this<Icon name="arrow"/></button>
            <button type="button" className="quiet" disabled={pending} onClick={() => setSkips(value => value + 1)}>Different one</button>
          </div>
        </section>}
        <div className="challenge-create-intro">{pending ? null : <div className="challenge-create-actions"><label className="challenge-rank">Surprise difficulty<select value={difficulty} onChange={e => { setDifficulty(e.target.value as typeof difficulty); setDifficultyChosen(true); }}><option value="hard">Hard</option><option value="expert">Expert</option><option value="master">Master</option><option value="impossible">Impossible</option></select></label>{difficultyChosen && recommendedDifficulty && <button type="button" className="quiet" onClick={() => setDifficultyChosen(false)}>Use recommended level</button>}<button type="button" className="quiet" disabled={!live} onClick={() => generate('surprise')}>Surprise me</button><div className="challenge-format-grid">{([
          ['logic-board', 'Generate logic riddle', puzzleInfo.logic],
          ['liars-board', 'Generate truth and lies riddle', puzzleInfo.liars],
          ['code-board', 'Generate code puzzle', puzzleInfo.code],
          ['assembly-board', 'Generate assembly puzzle', puzzleInfo.assembly],
          ['linked-board', 'Generate linked locks', puzzleInfo.linked],
          ['escape-board', 'Create escape route', puzzleInfo.escape],
        ] as const).map(([kind, label, info]) => <button type="button" key={kind} aria-label={label} disabled={!live && kind !== 'logic-board' && kind !== 'liars-board'} onClick={() => { if (kind === 'logic-board' && !live) void openLogicPractice(); else if (kind === 'liars-board' && !live) void openLiarsPractice(); else void generate(kind); }}><strong>{info.title}</strong><span>{info.does}</span><span>{info.how}</span>{pick.type === formatToType[kind] && <small>Recommended for you</small>}</button>)}
          <button type="button" aria-label={live ? 'Generate a movement puzzle' : 'Play a movement puzzle'} onClick={() => {if (live) void generate('drift-board'); else openMovementPractice();}}>
            <strong>{puzzleInfo.movement.title}</strong><span>{puzzleInfo.movement.does}</span><span>{puzzleInfo.movement.how}</span>{pick.type === 'movement' && <small>Recommended for you</small>}
          </button>
          <button type="button" aria-label="Generate a 3D machine" disabled={!live} onClick={() => void generate('machine')}>
            <strong>{puzzleInfo.machine.title}</strong><span>{puzzleInfo.machine.does}</span><span>{puzzleInfo.machine.how}</span>{pick.type === 'machine' && <small>Recommended for you</small>}
          </button>
          <button type="button" onClick={openNumberGrid}>
            <strong>{puzzleInfo.sudoku.title}</strong><span>{puzzleInfo.sudoku.does}</span><span>{puzzleInfo.sudoku.how}</span>{pick.type === 'sudoku' && <small>Recommended for you</small>}
          </button>
        </div></div>}</div>
        <details className="bring-own">
          <summary><span>Bring your own</span><Icon name="chevron"/></summary>
          <div role="group" aria-label="Bring your own" className="bring-own-options">
            {ownModes.map(([value,label]) => <button key={value} type="button" aria-pressed={mode === value} onClick={() => changeMode(value)}>{label}</button>)}
          </div>
        </details>
        {difficulty === 'impossible' && <p className="challenge-help">Impossible is a three-station route. Its 10–15 minute target is not yet measured; play at your own pace. Reduced motion follows your device settings.</p>}
        </div><div ref={playable} hidden={workspace !== 'puzzle'}>
        {creation && !numberGrid && !creation.logic && !creation.liars && originLabel(creation) && <p className="origin-line">{originLabel(creation)}</p>}
        {numberGrid && <><NumberGrid onComplete={() => finish('sudoku')}/><HowToPlay type="sudoku"/></>}
        {creation?.trial && <div className="trial-progress" aria-label={`Station ${creation.trial.stage} of ${creation.trial.total}`}><strong>Station {creation.trial.stage} of {creation.trial.total}</strong><div aria-hidden="true">{Array.from({ length: creation.trial.total }, (_, i) => <span key={i} className={i < creation.trial!.stage ? 'active' : ''} />)}</div></div>}
        {creation?.board && <div className={`code-board code-variant-${boardVariant(`${creation.board.title}|${creation.board.clues.map(clue => clue.digits).join('|')}`)}${creation.board.stage ? ' code-linked' : ''}${creation.trial ? ' code-escape' : ''}`}><div className="code-board-header"><div><h1 className="active-board-title" tabIndex={-1}>{creation.board.title}</h1>{creation.board.stage && <p className="board-source">Lock {creation.board.stage} of 2.</p>}<p>Each digit is distinct. “Present” counts all digits in the code, including those in the right place.</p>{creation.board.sharedDigits && <p>Use exactly these digits from the first lock: <strong>{[...creation.board.sharedDigits].join(' ' )}</strong>.</p>}</div><div className="code-lock" aria-hidden="true">{candidate.padEnd(5, '·').slice(0, 5).split('').map((digit, i) => <span key={i}>{digit}</span>)}</div></div>
          <div className="code-table-wrap"><table className="code-table"><thead><tr><th scope="col">Clue</th><th scope="col">In place</th><th scope="col">Present</th></tr></thead><tbody>{creation.board.clues.map((clue, i) => <tr key={i}><th scope="row"><span className="code-clue-number">{i + 1}</span> {clue.digits}</th><td>{clue.inPlace}</td><td>{clue.present}</td></tr>)}</tbody></table></div>
          <div className="challenge-work"><div><label className="challenge-label" htmlFor="code-candidate">Your five-digit code</label><div className="challenge-candidate"><input id="code-candidate" inputMode="numeric" maxLength={5} value={candidate} onChange={e => { setCandidate(e.target.value.replace(/\D/g, '')); setCheck(''); setCoach(null); }} placeholder="Enter code" /><button type="button" disabled={checking || solved || !candidate} onClick={checkCode}>Check code</button></div>{check && <p role="status" className="challenge-check">{check}</p>}</div>{scratch}</div></div>}
        {creation?.board && solved && !completionDismissed && <CompletionNotice detail="The code fits every clue." actionLabel="Another puzzle" onAction={nextFromPlay} onDismiss={() => setCompletionDismissed(true)} disabled={pending}/>}
        {creation?.assembly && <AssemblyPuzzle key={creation.assembly.id} board={creation.assembly} summary={creation.summary} status={creation.status} live={live} onPlay={playMachine} onNextStation={openNextStation} onComplete={() => finish('assembly')} onAnother={nextFromPlay}/>}
        {creation?.liars && <LiarsRiddle key={creation.liars.id} origin={originLabel(creation)} live={live} board={creation.liars} summary={creation.summary} onComplete={() => finish('liars')} onAnother={nextFromPlay}/>}
        {creation?.logic && <LogicRiddle key={creation.logic.id} origin={originLabel(creation)} live={live} board={creation.logic} summary={creation.summary} onComplete={() => finish('logic')} onAnother={nextFromPlay}/>}
        {creation?.drift && <DriftCourier key={movementKey} board={creation.drift}
          onNew={nextFromPlay} onComplete={() => finish('movement')}/>}
        {creation?.drift && <HowToPlay type="movement"/>}
        {creation?.readyToken && <div className="challenge-run"><div><strong>{creation.trial ? 'Final station ready' : 'Your machine is ready'}</strong><p>A verified machine is ready to explore in the workshop.</p></div><button type="button" className="primary" onClick={() => playMachine(creation.readyToken!)}>{creation.trial ? 'Enter final station' : 'Play verified machine'}</button></div>}
        {creation?.board && <div className="hint-panel"><div className="hint-heading"><div><h3>Follow the clues</h3></div><button type="button" disabled={checking || hints.length >= Math.min(3,creation.board.clues.length)} onClick={getHint}>{hints.length ? 'Next hint' : 'Get a hint'}</button></div>{hints.map((hint, i) => <DeductionCard key={i} deduction={hint} index={i} />)}</div>}
        {creation?.board && <HowToPlay key={creation.board.stage ? 'linked' : creation.trial ? 'escape' : 'code'} type={creation.board.stage ? 'linked' : creation.trial ? 'escape' : 'code'}/>}
        {creation?.board && hints.length > 0 && <section className="coach-panel"><div className="coach-heading"><div><h3>Clue coach</h3><p>Compare your candidate with one clue without using a guess.</p></div><button type="button" disabled={checking || !/^\d{5}$/.test(candidate) || new Set(candidate).size !== 5} onClick={askCoach}>Ask clue coach</button></div>{coach && coach.boardId === creation.board.id && coach.guess === candidate && <div className="coach-result" role="status"><strong>Clue {coach.result.clue.digits}</strong><div className="coach-counts"><span>Expected<br /><b>{coach.result.clue.inPlace}</b> in place · <b>{coach.result.clue.present}</b> present</span><span>Your candidate<br /><b>{coach.result.actualInPlace}</b> in place · <b>{coach.result.actualPresent}</b> present</span></div><p>{coach.result.tip}</p></div>}</section>}
        {creation?.board && (hints.length > 0 || solved) && !replaySteps && <div className="challenge-spoiler"><p>The solver's walkthrough can reveal the code.</p><button type="button" disabled={checking} onClick={revealCodeReplay}>Reveal walkthrough · spoiler</button></div>}
        {deductions && deductions.length > 0 && <section className="deduction-walkthrough"><h3>How the clues narrow the code</h3><DeductionCard deduction={deductions[deductionStep]} index={deductionStep} /><div className="challenge-replay-controls"><button type="button" disabled={deductionStep === 0} onClick={() => setDeductionStep(deductionStep - 1)}>Previous clue</button><span>{deductionStep + 1} / {deductions.length}</span><button type="button" disabled={deductionStep >= deductions.length - 1} onClick={() => setDeductionStep(deductionStep + 1)}>Next clue</button></div></section>}
        {creation?.board && replaySteps && <Replay initiallyVisible key={creation.board.id} steps={replaySteps} summary={creation.summary} status={creation.status} onPlay={playMachine} />}
        {creation && !creation.board && !creation.assembly && !creation.logic && !creation.liars && !creation.drift && !creation.readyToken && <p className="challenge-status">{creation.summary}</p>}
        {creation && !creation.board && !creation.assembly && !creation.logic && !creation.liars && !creation.drift && creation.steps.length > 0 && <Replay key="surprise" steps={creation.steps} summary={creation.summary} status={creation.status} readyToken={creation.readyToken} onPlay={playMachine} />}
        </div>
      </>
      {workspace === 'studio' && mode === 'teaser' && <><div className="challenge-intro"><div><h3>{usingExample ? 'The four-digit lock' : 'Your brain teaser'}</h3><p>{usingExample ? 'Find the code. Every digit is different. “Present” includes digits already in the right place.' : 'Use the space below to keep track of your own thinking.'}</p></div><button type="button" onClick={() => { setUsingExample(!usingExample); setCheck(''); setTeaserComplete(false); }}>{usingExample ? 'Write your own' : 'Load example'}</button></div>
        {usingExample ? <div className="challenge-clues" aria-label="Code clues">{clues.map(([guess, place, present], i) => <div className="challenge-clue" key={guess}><span className="challenge-clue-number">{i + 1}</span><strong>{guess}</strong><span>{place} in place</span><span>{present} present</span></div>)}</div> : <><label className="challenge-label" htmlFor="challenge-prompt">Challenge and clues</label><textarea id="challenge-prompt" value={prompt} onChange={e => setPrompt(e.target.value)} rows={7} placeholder="Paste your brain teaser and all the clues the solver needs." /></>}
        <div className="challenge-work"><div><label className="challenge-label" htmlFor="challenge-candidate">Your candidate</label><div className="challenge-candidate"><input id="challenge-candidate" value={candidate} onChange={e => { setCandidate(e.target.value); setCheck(''); }} placeholder={usingExample ? 'Four digits' : 'Your answer'} /><button type="button" disabled={!usingExample || !candidate.trim()} onClick={() => { const matched = candidate.trim() === '4271'; setCheck(matched ? 'That opens the lock.' : 'Not quite. Revisit the clues and try again.'); setTeaserComplete(matched); if (matched) onComplete('teaser'); }}>Check answer</button></div>{check && <p role="status" className="challenge-check">{check}</p>}<p className="challenge-help">Your answer stays separate from the agent’s attempt.</p></div>{usingExample && scratch}</div>
        <HowToPlay type="teaser"/>
        {usingExample && teaserComplete && <CompletionNotice detail="You solved the four-digit teaser." actionLabel="Choose another puzzle" onAction={() => changeMode('create')} onDismiss={() => setTeaserComplete(false)}/>}
        {!usingExample && <label className="challenge-answer">Optional private answer <span>Used to check the agent’s answer; omitted from its prompt.</span><input type="text" value={privateAnswer} onChange={e => setPrivateAnswer(e.target.value)} placeholder="Leave blank for an unverified attempt" autoComplete="off" /></label>}</>}
      {workspace === 'studio' && mode === 'machine' && <div className="challenge-form"><h3>Load a machine</h3><p>Advanced: paste a machine specification as JSON. The solver will try it through the public controls.</p><label className="challenge-label" htmlFor="challenge-machine">Machine JSON</label><textarea id="challenge-machine" rows={9} value={machine} onChange={e => setMachine(e.target.value)} placeholder={'{\n  "…": "…"\n}'} spellCheck={false} /></div>}
      {workspace === 'studio' && mode === 'idea' && <div className="challenge-form"><h3>Design an idea</h3><p>Describe the mechanism or reasoning challenge you want to see.</p><label className="challenge-label" htmlFor="challenge-idea">Your idea</label><textarea id="challenge-idea" rows={7} value={idea} onChange={e => setIdea(e.target.value)} placeholder="Describe your idea…" /></div>}
      {workspace === 'studio' && mode !== 'create' && <><div className="challenge-run"><div><strong>Agent solver</strong><p>{live ? 'The solver works independently. A run can take up to two minutes.' : 'Agent runs are unavailable offline. You can still solve the example.'}</p></div>{pending ? <button type="button" onClick={resetRun}>Cancel run</button> : <button type="button" className="primary" disabled={!live} onClick={run}>Start agent solver</button>}</div>{result && <Replay key={result.summary} steps={result.steps} summary={result.summary} status={result.status} readyToken={result.readyToken} onPlay={playMachine} />}</>}
    </div>
  </section>;
}
